export interface SqliteMigration {
  version: number;
  name: string;
  statements: string[];
}

/**
 * Initial MaKSET SQLite schema (v1).
 *
 * Key architectural invariants:
 * - Longitudinal patient records: patients.id is an immutable UUID and encounters are readable/appendable
 *   across all participating facilities; origin_facility_id tracks enrollment attribution only.
 * - 100,000-ID Digital Health ID pilot ceiling: short_id enforces uniqueness among confirmed non-deleted
 *   records, supporting 5-digit pilot IDs ('00000'-'99999') with safe expansion beyond 100,000 if needed.
 * - Referrals remain a separate clinical handoff workflow, independent of longitudinal chart access.
 * - Zero plaintext passwords stored anywhere in SQLite.
 */
export const MIGRATION_001_INITIAL_SCHEMA: SqliteMigration = {
  version: 1,
  name: '001_initial_makset_schema',
  statements: [
    // 1. Administrative Geography & Facilities
    `CREATE TABLE IF NOT EXISTS states (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      zone TEXT NOT NULL,
      created_at TEXT NOT NULL
    );`,

    `CREATE TABLE IF NOT EXISTS lgas (
      id TEXT PRIMARY KEY NOT NULL,
      state_id TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT,
      UNIQUE (state_id, name)
    );`,

    `CREATE INDEX IF NOT EXISTS idx_lgas_state ON lgas (state_id);`,

    `CREATE TABLE IF NOT EXISTS facilities (
      id TEXT PRIMARY KEY NOT NULL,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('PHC', 'Hospital', 'Other')),
      custom_type_label TEXT NULL,
      state_id TEXT NOT NULL,
      state_name TEXT NOT NULL,
      lga_id TEXT NOT NULL,
      lga_name TEXT NOT NULL,
      ward TEXT NOT NULL,
      address TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'Suspended', 'Maintenance')),
      admin_name TEXT NULL,
      admin_email TEXT NULL,
      is_sample INTEGER NOT NULL DEFAULT 0,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT NULL,
      FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT,
      FOREIGN KEY (lga_id) REFERENCES lgas(id) ON DELETE RESTRICT
    );`,

    `CREATE INDEX IF NOT EXISTS idx_facilities_geo_status ON facilities (state_id, lga_id, status);`,

    `CREATE TABLE IF NOT EXISTS device_config (
      id TEXT PRIMARY KEY NOT NULL DEFAULT 'primary',
      device_fingerprint TEXT NOT NULL,
      configured INTEGER NOT NULL DEFAULT 0,
      facility_id TEXT NULL,
      code TEXT NULL,
      name TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL DEFAULT 'PHC' CHECK (type IN ('PHC', 'Hospital', 'Other')),
      lga_id TEXT NULL,
      lga_name TEXT NOT NULL DEFAULT '',
      state_id TEXT NULL,
      state_name TEXT NOT NULL DEFAULT '',
      ward TEXT NOT NULL DEFAULT '',
      address TEXT NULL,
      onboarded_at TEXT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE SET NULL
    );`,

    `CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,

    // 2. Staff & Administrative Accounts Cache (no plaintext passwords)
    `CREATE TABLE IF NOT EXISTS user_accounts_cache (
      id TEXT PRIMARY KEY NOT NULL,
      staff_code TEXT NOT NULL UNIQUE,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      contact_email TEXT NULL,
      role TEXT NOT NULL CHECK (role IN (
        'supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin',
        'facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst'
      )),
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Suspended', 'Terminated', 'Blocked')),
      assigned_state_id TEXT NULL,
      assigned_lga_id TEXT NULL,
      assigned_facility_id TEXT NULL,
      facility_name TEXT NOT NULL DEFAULT '',
      perm_patients INTEGER NOT NULL DEFAULT 0,
      perm_clinical_encounters INTEGER NOT NULL DEFAULT 0,
      perm_laboratory INTEGER NOT NULL DEFAULT 0,
      perm_pharmacy INTEGER NOT NULL DEFAULT 0,
      perm_referrals INTEGER NOT NULL DEFAULT 0,
      perm_reports_dashboards INTEGER NOT NULL DEFAULT 0,
      perm_manage_staff INTEGER NOT NULL DEFAULT 0,
      offline_verifier_hash TEXT NULL,
      created_at TEXT NOT NULL,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      deleted_at TEXT NULL,
      FOREIGN KEY (assigned_state_id) REFERENCES states(id) ON DELETE SET NULL,
      FOREIGN KEY (assigned_lga_id) REFERENCES lgas(id) ON DELETE SET NULL,
      FOREIGN KEY (assigned_facility_id) REFERENCES facilities(id) ON DELETE SET NULL
    );`,

    `CREATE INDEX IF NOT EXISTS idx_users_role_facility ON user_accounts_cache (role, assigned_facility_id, status);`,

    // 3. Longitudinal Patient Identity & Future Biometric / NIN Hooks
    `CREATE TABLE IF NOT EXISTS patients (
      id TEXT PRIMARY KEY NOT NULL,
      legacy_patient_code TEXT NULL UNIQUE,
      short_id TEXT NOT NULL,
      short_id_status TEXT NOT NULL DEFAULT 'local-provisional' CHECK (short_id_status IN ('local-provisional', 'confirmed')),
      origin_facility_id TEXT NULL,
      linked_mother_id TEXT NULL,
      full_name TEXT NOT NULL,
      sex TEXT NOT NULL,
      age_label TEXT NOT NULL,
      dob TEXT NULL,
      phone TEXT NULL,
      ward TEXT NULL,
      address TEXT NULL,
      allergies TEXT NOT NULL DEFAULT '',
      blood_group TEXT NOT NULL DEFAULT 'Unknown',
      id_verified TEXT NULL CHECK (id_verified IN ('Verified', 'Not verified')),
      nin_verification_status TEXT NOT NULL DEFAULT 'unverified' CHECK (nin_verification_status IN ('unverified', 'pending_approval', 'verified')),
      biometric_enrolled INTEGER NOT NULL DEFAULT 0,
      biometric_template_ref TEXT NULL,
      created_by_id TEXT NULL,
      created_at TEXT NOT NULL,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE,
      deleted_at TEXT NULL,
      FOREIGN KEY (origin_facility_id) REFERENCES facilities(id) ON DELETE SET NULL,
      FOREIGN KEY (linked_mother_id) REFERENCES patients(id) ON DELETE SET NULL
    );`,

    `CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_short_id_confirmed
       ON patients (short_id)
       WHERE short_id_status = 'confirmed' AND deleted_at IS NULL;`,

    `CREATE INDEX IF NOT EXISTS idx_patients_short_id_lookup
       ON patients (short_id)
       WHERE deleted_at IS NULL;`,

    `CREATE INDEX IF NOT EXISTS idx_patients_name_lookup
       ON patients (full_name COLLATE NOCASE)
       WHERE deleted_at IS NULL;`,

    `CREATE INDEX IF NOT EXISTS idx_patients_mother
       ON patients (linked_mother_id)
       WHERE linked_mother_id IS NOT NULL;`,

    `CREATE TABLE IF NOT EXISTS patient_sensitive_local (
      patient_id TEXT PRIMARY KEY NOT NULL,
      nin_masked TEXT NULL,
      nin_local_encrypted TEXT NULL,
      nin_blind_hash TEXT NULL,
      pin_hash TEXT NULL,
      nin_updated_at TEXT NULL,
      nin_updated_by TEXT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
    );`,

    `CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_sensitive_nin_hash
       ON patient_sensitive_local (nin_blind_hash)
       WHERE nin_blind_hash IS NOT NULL;`,

    `CREATE TABLE IF NOT EXISTS patient_id_reconciliations (
      id TEXT PRIMARY KEY NOT NULL,
      patient_id TEXT NOT NULL,
      provisional_short_id TEXT NOT NULL,
      confirmed_short_id TEXT NOT NULL,
      origin_device_id TEXT NULL,
      reconciled_at TEXT NOT NULL,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
    );`,

    `CREATE TABLE IF NOT EXISTS patient_verification_events (
      id TEXT PRIMARY KEY NOT NULL,
      patient_id TEXT NOT NULL,
      facility_id TEXT NULL,
      staff_id TEXT NULL,
      method TEXT NOT NULL,
      emergency_reason TEXT NULL,
      verified INTEGER NOT NULL DEFAULT 1,
      verification_token TEXT NULL,
      verified_at TEXT NOT NULL,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
    );`,

    // 4. Longitudinal Clinical Encounters, Immunizations & Append-Only Amendments
    `CREATE TABLE IF NOT EXISTS encounters (
      id TEXT PRIMARY KEY NOT NULL,
      legacy_uid TEXT NULL UNIQUE,
      patient_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      encounter_type TEXT NOT NULL CHECK (encounter_type IN (
        'OPD', 'Inpatient', 'ANC', 'Labour/Delivery', 'PNC',
        'Immunization', 'Family Planning', 'Growth and Nutrition'
      )),
      occurred_at TEXT NOT NULL,
      display_time TEXT NOT NULL,
      recorded_by_id TEXT NULL,
      recorded_by_name TEXT NOT NULL,
      complaint TEXT NOT NULL DEFAULT '',
      labs_json TEXT NOT NULL DEFAULT '[]',
      results_json TEXT NOT NULL DEFAULT '[]',
      diagnosis TEXT NOT NULL DEFAULT '',
      diagnosis_method TEXT NOT NULL DEFAULT 'Confirmed by laboratory',
      rx_json TEXT NOT NULL DEFAULT '[]',
      newborn_rx_json TEXT NOT NULL DEFAULT '[]',
      rx_status_summary TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      workflow_status TEXT NOT NULL DEFAULT 'completed' CHECK (workflow_status IN ('open', 'completed')),
      stage INTEGER NOT NULL DEFAULT 2 CHECK (stage IN (1, 2)),
      bypass_reason TEXT NULL,
      clinical_details_json TEXT NOT NULL DEFAULT '{}',
      synced INTEGER NOT NULL DEFAULT 0,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE,
      deleted_at TEXT NULL,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT
    );`,

    `CREATE INDEX IF NOT EXISTS idx_encounters_patient_time
       ON encounters (patient_id, occurred_at DESC)
       WHERE deleted_at IS NULL;`,

    `CREATE INDEX IF NOT EXISTS idx_encounters_facility_type
       ON encounters (facility_id, encounter_type, workflow_status, occurred_at DESC)
       WHERE deleted_at IS NULL;`,

    `CREATE TABLE IF NOT EXISTS encounter_immunizations (
      id TEXT PRIMARY KEY NOT NULL,
      encounter_id TEXT NOT NULL,
      patient_id TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      vaccine_name TEXT NOT NULL,
      age_stage TEXT NULL,
      status TEXT NOT NULL CHECK (status IN ('Received', 'Not received')),
      administered_at TEXT NOT NULL,
      FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT,
      UNIQUE (encounter_id, vaccine_name)
    );`,

    `CREATE INDEX IF NOT EXISTS idx_imm_patient_vaccine
       ON encounter_immunizations (patient_id, vaccine_name, administered_at DESC);`,

    `CREATE TABLE IF NOT EXISTS encounter_amendments (
      id TEXT PRIMARY KEY NOT NULL,
      encounter_id TEXT NOT NULL,
      amended_by_id TEXT NULL,
      amended_by_name TEXT NOT NULL,
      field_name TEXT NOT NULL,
      previous_value_json TEXT NOT NULL,
      new_value_json TEXT NOT NULL,
      amendment_reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE RESTRICT
    );`,

    // 5. Facility-Scoped Laboratory & Pharmacy Queues
    `CREATE TABLE IF NOT EXISTS lab_orders (
      id TEXT PRIMARY KEY NOT NULL,
      legacy_uid TEXT NULL UNIQUE,
      encounter_id TEXT NULL,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      tests_summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Cancelled')),
      ordered_at TEXT NOT NULL,
      display_created_at TEXT NOT NULL,
      completed_at TEXT NULL,
      completed_by_id TEXT NULL,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT
    );`,

    `CREATE INDEX IF NOT EXISTS idx_lab_orders_facility_status
       ON lab_orders (facility_id, status, ordered_at DESC);`,

    `CREATE TABLE IF NOT EXISTS lab_order_items (
      id TEXT PRIMARY KEY NOT NULL,
      lab_order_id TEXT NOT NULL,
      test_name TEXT NOT NULL,
      result_status TEXT NULL CHECK (result_status IN ('Negative', 'Positive', 'Recorded')),
      result_value TEXT NULL,
      recorded_at TEXT NULL,
      FOREIGN KEY (lab_order_id) REFERENCES lab_orders(id) ON DELETE CASCADE
    );`,

    `CREATE TABLE IF NOT EXISTS pharmacy_orders (
      id TEXT PRIMARY KEY NOT NULL,
      legacy_uid TEXT NULL UNIQUE,
      encounter_id TEXT NULL,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      target_recipient TEXT NOT NULL DEFAULT 'patient' CHECK (target_recipient IN ('patient', 'mother', 'newborn')),
      meds_summary TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Completed', 'Cancelled')),
      ordered_at TEXT NOT NULL,
      display_created_at TEXT NOT NULL,
      dispensed_at TEXT NULL,
      dispensed_by_id TEXT NULL,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT
    );`,

    `CREATE INDEX IF NOT EXISTS idx_pharm_orders_facility_status
       ON pharmacy_orders (facility_id, status, ordered_at DESC);`,

    `CREATE TABLE IF NOT EXISTS encounter_medication_orders (
      id TEXT PRIMARY KEY NOT NULL,
      pharmacy_order_id TEXT NOT NULL,
      encounter_id TEXT NULL,
      source TEXT NOT NULL CHECK (source IN ('catalogue', 'manual')),
      recipient TEXT NOT NULL DEFAULT 'patient' CHECK (recipient IN ('patient', 'mother', 'newborn')),
      drug_name TEXT NOT NULL,
      strength TEXT NULL,
      dose TEXT NULL,
      route TEXT NULL,
      frequency TEXT NULL,
      duration TEXT NULL,
      quantity TEXT NULL,
      instructions TEXT NULL,
      display_label TEXT NOT NULL,
      dispensing_status TEXT NULL CHECK (dispensing_status IN ('Fully dispensed', 'Partially dispensed', 'Not available')),
      FOREIGN KEY (pharmacy_order_id) REFERENCES pharmacy_orders(id) ON DELETE CASCADE,
      FOREIGN KEY (encounter_id) REFERENCES encounters(id) ON DELETE CASCADE
    );`,

    // 6. Registered-Facility Referrals (Independent of Longitudinal Record Access)
    `CREATE TABLE IF NOT EXISTS referrals (
      id TEXT PRIMARY KEY NOT NULL,
      referral_code TEXT NOT NULL UNIQUE,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      origin_encounter_id TEXT NULL,
      from_facility_id TEXT NOT NULL,
      from_facility_name TEXT NOT NULL,
      to_facility_id TEXT NOT NULL,
      to_facility_name TEXT NOT NULL,
      reason TEXT NOT NULL,
      urgency TEXT NOT NULL CHECK (urgency IN ('Emergency', 'Urgent', 'Routine')),
      treatment_given TEXT NOT NULL DEFAULT '',
      summary_lines_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'Queued' CHECK (status IN ('Queued', 'Delivered', 'Accepted', 'Completed')),
      display_time TEXT NOT NULL,
      feedback TEXT NOT NULL DEFAULT '',
      auto_accept_prompted INTEGER NOT NULL DEFAULT 0,
      accepted_at TEXT NULL,
      completed_at TEXT NULL,
      created_at TEXT NOT NULL,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (origin_encounter_id) REFERENCES encounters(id) ON DELETE SET NULL,
      FOREIGN KEY (from_facility_id) REFERENCES facilities(id) ON DELETE RESTRICT,
      FOREIGN KEY (to_facility_id) REFERENCES facilities(id) ON DELETE RESTRICT
    );`,

    `CREATE INDEX IF NOT EXISTS idx_referrals_to_status ON referrals (to_facility_id, status, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_referrals_from_time ON referrals (from_facility_id, created_at DESC);`,
    `CREATE INDEX IF NOT EXISTS idx_referrals_patient ON referrals (patient_id, created_at DESC);`,

    `CREATE TABLE IF NOT EXISTS referral_clinical_snapshots (
      referral_id TEXT PRIMARY KEY NOT NULL,
      patient_short_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      sex TEXT NOT NULL,
      age_label TEXT NOT NULL,
      blood_group TEXT NOT NULL,
      allergies TEXT NOT NULL,
      clinical_summary_json TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      FOREIGN KEY (referral_id) REFERENCES referrals(id) ON DELETE CASCADE
    );`,

    // 7. Surveillance, Reporting Metrics & Notifications
    `CREATE TABLE IF NOT EXISTS surveillance_notifications (
      id TEXT PRIMARY KEY NOT NULL,
      disease TEXT NOT NULL,
      onset_date TEXT NOT NULL,
      reported_at TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      lga_id TEXT NOT NULL,
      state_id TEXT NOT NULL,
      patient_id TEXT NULL,
      patient_label TEXT NOT NULL,
      age_group TEXT NOT NULL,
      sex TEXT NOT NULL,
      symptoms_json TEXT NOT NULL DEFAULT '[]',
      sample_taken TEXT NOT NULL DEFAULT 'No',
      lab_result TEXT NULL,
      case_classification TEXT NOT NULL DEFAULT 'Suspected' CHECK (case_classification IN ('Suspected', 'Confirmed', 'Probable', 'Ruled Out')),
      investigation_status TEXT NOT NULL DEFAULT 'Pending Investigation' CHECK (investigation_status IN ('Pending Investigation', 'Under Investigation', 'Sample Collected', 'Closed')),
      confirmation_status TEXT NOT NULL DEFAULT 'Pending Lab' CHECK (confirmation_status IN ('Pending Lab', 'Confirmed Positive', 'Negative', 'Clinical Match')),
      is_new_alert INTEGER NOT NULL DEFAULT 1,
      reported_by TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      is_sample_data INTEGER NOT NULL DEFAULT 0,
      client_updated_at TEXT NOT NULL,
      server_updated_at TEXT NULL,
      sync_version INTEGER NOT NULL DEFAULT 1,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT,
      FOREIGN KEY (lga_id) REFERENCES lgas(id) ON DELETE RESTRICT,
      FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE RESTRICT,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE SET NULL
    );`,

    `CREATE INDEX IF NOT EXISTS idx_surv_geo_status ON surveillance_notifications (state_id, lga_id, facility_id, investigation_status);`,

    `CREATE TABLE IF NOT EXISTS surveillance_case_history (
      id TEXT PRIMARY KEY NOT NULL,
      surveillance_id TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      actor_label TEXT NOT NULL,
      action TEXT NOT NULL,
      FOREIGN KEY (surveillance_id) REFERENCES surveillance_notifications(id) ON DELETE CASCADE
    );`,

    `CREATE TABLE IF NOT EXISTS case_notifications (
      id TEXT PRIMARY KEY NOT NULL,
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      facility_id TEXT NOT NULL,
      disease TEXT NOT NULL,
      onset_date TEXT NOT NULL,
      symptoms_json TEXT NOT NULL DEFAULT '[]',
      sample_taken TEXT NOT NULL DEFAULT 'No',
      notes TEXT NOT NULL DEFAULT '',
      display_time TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      idempotency_key TEXT NULL UNIQUE,
      FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE RESTRICT,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE RESTRICT
    );`,

    `CREATE TABLE IF NOT EXISTS facility_health_metrics (
      facility_id TEXT PRIMARY KEY NOT NULL,
      is_sample_data INTEGER NOT NULL DEFAULT 0,
      period_label TEXT NOT NULL,
      patients_registered INTEGER NOT NULL DEFAULT 0,
      clinical_encounters INTEGER NOT NULL DEFAULT 0,
      opd_visits INTEGER NOT NULL DEFAULT 0,
      anc_visits INTEGER NOT NULL DEFAULT 0,
      immunizations INTEGER NOT NULL DEFAULT 0,
      maternal_health_visits INTEGER NOT NULL DEFAULT 0,
      child_health_visits INTEGER NOT NULL DEFAULT 0,
      deliveries INTEGER NOT NULL DEFAULT 0,
      referrals_out INTEGER NOT NULL DEFAULT 0,
      referrals_in INTEGER NOT NULL DEFAULT 0,
      lab_tests INTEGER NOT NULL DEFAULT 0,
      pharmacy_dispensed INTEGER NOT NULL DEFAULT 0,
      reporting_performance_pct REAL NOT NULL DEFAULT 0,
      monthly_trend_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (facility_id) REFERENCES facilities(id) ON DELETE CASCADE
    );`,

    `CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY NOT NULL,
      facility_id TEXT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('lab', 'ph', 'ref')),
      patient_id TEXT NOT NULL,
      patient_name TEXT NOT NULL,
      encounter_id TEXT NULL,
      referral_id TEXT NULL,
      message TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      display_time TEXT NOT NULL,
      created_at TEXT NOT NULL
    );`,

    `CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications (is_read, created_at DESC);`,

    // 8. Share Logs, Immutable Audit Logs, Sync Outbox & Migration Metadata
    `CREATE TABLE IF NOT EXISTS share_logs (
      id TEXT PRIMARY KEY NOT NULL,
      patient_id TEXT NULL,
      patient_name TEXT NOT NULL,
      facility_id TEXT NULL,
      channel TEXT NOT NULL,
      target TEXT NOT NULL,
      reason TEXT NOT NULL,
      display_time TEXT NOT NULL,
      shared_at TEXT NOT NULL,
      idempotency_key TEXT NULL UNIQUE
    );`,

    `CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY NOT NULL,
      actor_id TEXT NULL,
      actor_name TEXT NOT NULL,
      facility_id TEXT NULL,
      action_type TEXT NOT NULL,
      entity_table TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      origin_device_id TEXT NULL,
      idempotency_key TEXT NULL UNIQUE
    );`,

    `CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);`,

    `CREATE TABLE IF NOT EXISTS local_sync_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      idempotency_key TEXT NOT NULL UNIQUE,
      entity_table TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      operation TEXT NOT NULL CHECK (operation IN ('upsert', 'amend', 'status_transition', 'delete')),
      payload_json TEXT NOT NULL,
      base_sync_version INTEGER NOT NULL DEFAULT 0,
      dependency_tier INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_flight', 'conflict', 'failed')),
      retry_count INTEGER NOT NULL DEFAULT 0,
      next_retry_at TEXT NULL,
      last_error TEXT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,

    `CREATE INDEX IF NOT EXISTS idx_outbox_queue ON local_sync_outbox (status, dependency_tier, id);`,

    `CREATE TABLE IF NOT EXISTS sync_state (
      key TEXT PRIMARY KEY NOT NULL,
      last_server_cursor TEXT NULL,
      last_push_at TEXT NULL,
      last_pull_at TEXT NULL,
      last_sync_status TEXT NULL,
      last_sync_error TEXT NULL
    );`,

    `CREATE TABLE IF NOT EXISTS migration_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );`,
  ],
};

export const LOCAL_MIGRATIONS: SqliteMigration[] = [MIGRATION_001_INITIAL_SCHEMA];
