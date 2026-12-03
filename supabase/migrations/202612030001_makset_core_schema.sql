-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 001: Core Tables & Indexes
-- Stage 3: Cloud Database Foundation (SQLite-compatible, longitudinal EHR)
-- ============================================================================
-- Core architectural invariants:
--   1. Longitudinal patient records: patients.id (UUID) is immutable and shared
--      across all participating MaKSET facilities; origin_facility_id records
--      enrollment attribution only and NEVER restricts future care.
--   2. Referrals are an independent care-handoff workflow, never a gate on
--      longitudinal record visibility.
--   3. Completed clinical encounters are protected from direct overwrite and
--      corrected via append-only encounter_amendments.
--   4. Sensitive NIN data is isolated in patient_sensitive_identifiers.
--   5. Zero plaintext passwords or offline credential hashes in cloud tables.
-- ============================================================================

-- 1. Administrative Hierarchy & Facilities
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.states (
  id text PRIMARY KEY,
  name text NOT NULL UNIQUE,
  code text NOT NULL UNIQUE,
  zone text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.lgas (
  id text PRIMARY KEY,
  state_id text NOT NULL REFERENCES public.states(id) ON DELETE RESTRICT,
  name text NOT NULL,
  code text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (state_id, name)
);

CREATE INDEX IF NOT EXISTS idx_lgas_state
  ON public.lgas (state_id);

CREATE TABLE IF NOT EXISTS public.facilities (
  id text PRIMARY KEY,
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('PHC', 'Hospital', 'Other')),
  custom_type_label text NULL,
  state_id text NOT NULL REFERENCES public.states(id) ON DELETE RESTRICT,
  state_name text NOT NULL,
  lga_id text NOT NULL REFERENCES public.lgas(id) ON DELETE RESTRICT,
  lga_name text NOT NULL,
  ward text NOT NULL,
  address text NOT NULL,
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Inactive', 'Suspended', 'Maintenance')),
  admin_name text NULL,
  admin_email text NULL,
  is_sample boolean NOT NULL DEFAULT false,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  deleted_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_facilities_geo_status
  ON public.facilities (state_id, lga_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_facilities_server_updated
  ON public.facilities (server_updated_at);

CREATE TABLE IF NOT EXISTS public.device_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  device_fingerprint text NOT NULL UNIQUE,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  configured boolean NOT NULL DEFAULT false,
  onboarded_by_user_id text NULL,
  onboarded_at timestamptz NULL,
  last_seen_at timestamptz NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key text PRIMARY KEY,
  value_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Staff & Administrative Accounts (Supabase Auth linked in Stage 4)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.user_accounts (
  id text PRIMARY KEY,
  auth_user_id uuid NULL UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  staff_code text NOT NULL UNIQUE,
  username text NOT NULL UNIQUE,
  full_name text NOT NULL,
  contact_email text NULL,
  role text NOT NULL CHECK (role IN (
    'supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin',
    'facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst'
  )),
  status text NOT NULL DEFAULT 'Active'
    CHECK (status IN ('Active', 'Suspended', 'Terminated', 'Blocked')),
  assigned_state_id text NULL REFERENCES public.states(id) ON DELETE SET NULL,
  assigned_lga_id text NULL REFERENCES public.lgas(id) ON DELETE SET NULL,
  assigned_facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  facility_name text NOT NULL DEFAULT '',
  perm_patients boolean NOT NULL DEFAULT false,
  perm_clinical_encounters boolean NOT NULL DEFAULT false,
  perm_laboratory boolean NOT NULL DEFAULT false,
  perm_pharmacy boolean NOT NULL DEFAULT false,
  perm_referrals boolean NOT NULL DEFAULT false,
  perm_reports_dashboards boolean NOT NULL DEFAULT false,
  perm_manage_staff boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  deleted_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_user_accounts_role_facility
  ON public.user_accounts (role, assigned_facility_id, status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_accounts_geo
  ON public.user_accounts (assigned_state_id, assigned_lga_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_accounts_username_lower
  ON public.user_accounts (lower(username))
  WHERE deleted_at IS NULL;

-- 3. Longitudinal Patient Identity & Protected NIN Isolation
-- ----------------------------------------------------------------------------

-- Supports 5-digit pilot Digital Health IDs (10000..99999) with overflow to 6 digits (100000..999999)
CREATE SEQUENCE IF NOT EXISTS public.digital_health_id_seq
  AS bigint
  START WITH 10000
  INCREMENT BY 1
  MINVALUE 10000
  MAXVALUE 999999
  NO CYCLE;

CREATE TABLE IF NOT EXISTS public.patients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legacy_patient_code text NULL UNIQUE,
  short_id text NOT NULL CHECK (short_id ~ '^[0-9]{5,6}$'),
  short_id_status text NOT NULL DEFAULT 'confirmed'
    CHECK (short_id_status IN ('local-provisional', 'confirmed')),
  origin_facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  linked_mother_id uuid NULL REFERENCES public.patients(id) ON DELETE SET NULL,
  full_name text NOT NULL,
  sex text NOT NULL,
  age_label text NOT NULL,
  dob text NULL,
  phone text NULL,
  ward text NULL,
  address text NULL,
  allergies text NOT NULL DEFAULT '',
  blood_group text NOT NULL DEFAULT 'Unknown',
  id_verified text NULL CHECK (id_verified IN ('Verified', 'Not verified')),
  nin_verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (nin_verification_status IN ('unverified', 'pending_approval', 'verified')),
  created_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE,
  deleted_at timestamptz NULL,
  CHECK (linked_mother_id IS NULL OR linked_mother_id <> id)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patients_short_id_confirmed
  ON public.patients (short_id)
  WHERE short_id_status = 'confirmed' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_patients_short_id_lookup
  ON public.patients (short_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_patients_name_pattern
  ON public.patients (lower(full_name) text_pattern_ops)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_patients_name_fts
  ON public.patients USING gin (to_tsvector('simple', full_name))
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_patients_phone_lookup
  ON public.patients (phone)
  WHERE phone IS NOT NULL AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_patients_mother
  ON public.patients (linked_mother_id)
  WHERE linked_mother_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_patients_server_updated
  ON public.patients (server_updated_at)
  WHERE deleted_at IS NULL;

-- Strictly isolated sensitive NIN storage (never exposed in general patient directory queries)
CREATE TABLE IF NOT EXISTS public.patient_sensitive_identifiers (
  patient_id uuid PRIMARY KEY REFERENCES public.patients(id) ON DELETE CASCADE,
  nin_masked text NULL,
  nin_ciphertext text NULL,
  nin_blind_hash text NULL,
  nin_updated_at timestamptz NULL,
  nin_updated_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  nin_updated_by_name text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_sensitive_nin_blind_hash
  ON public.patient_sensitive_identifiers (nin_blind_hash)
  WHERE nin_blind_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.patient_id_reconciliations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  provisional_short_id text NOT NULL,
  confirmed_short_id text NOT NULL,
  origin_device_id text NULL,
  reconciled_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (patient_id, provisional_short_id, confirmed_short_id)
);

CREATE INDEX IF NOT EXISTS idx_patient_reconciliations_patient
  ON public.patient_id_reconciliations (patient_id, reconciled_at DESC);

CREATE TABLE IF NOT EXISTS public.patient_verification_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  staff_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  method text NOT NULL,
  emergency_reason text NULL,
  verified boolean NOT NULL DEFAULT true,
  verified_at timestamptz NOT NULL DEFAULT now(),
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_patient_verification_patient_time
  ON public.patient_verification_events (patient_id, verified_at DESC);

-- 4. Longitudinal Clinical Encounters, Immunizations & Append-Only Amendments
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.encounters (
  id text PRIMARY KEY,
  legacy_uid text NULL UNIQUE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  encounter_type text NOT NULL CHECK (encounter_type IN (
    'OPD', 'Inpatient', 'ANC', 'Labour/Delivery', 'PNC',
    'Immunization', 'Family Planning', 'Growth and Nutrition'
  )),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  display_time text NOT NULL,
  recorded_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  recorded_by_name text NOT NULL,
  complaint text NOT NULL DEFAULT '',
  labs_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  results_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  diagnosis text NOT NULL DEFAULT '',
  diagnosis_method text NOT NULL DEFAULT 'Confirmed by laboratory',
  rx_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  newborn_rx_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  rx_status_summary text NOT NULL DEFAULT '',
  outcome text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  workflow_status text NOT NULL DEFAULT 'completed'
    CHECK (workflow_status IN ('open', 'completed')),
  stage smallint NOT NULL DEFAULT 2 CHECK (stage IN (1, 2)),
  bypass_reason text NULL,
  clinical_details_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE,
  deleted_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_encounters_patient_time
  ON public.encounters (patient_id, occurred_at ASC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_encounters_facility_type
  ON public.encounters (facility_id, encounter_type, workflow_status, occurred_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_encounters_server_updated
  ON public.encounters (server_updated_at)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.encounter_immunizations (
  id text PRIMARY KEY,
  encounter_id text NOT NULL REFERENCES public.encounters(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  vaccine_name text NOT NULL,
  age_stage text NULL,
  status text NOT NULL CHECK (status IN ('Received', 'Not received')),
  administered_at date NOT NULL,
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (encounter_id, vaccine_name)
);

CREATE INDEX IF NOT EXISTS idx_imm_patient_vaccine
  ON public.encounter_immunizations (patient_id, vaccine_name, administered_at DESC);

CREATE TABLE IF NOT EXISTS public.encounter_amendments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id text NOT NULL REFERENCES public.encounters(id) ON DELETE RESTRICT,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  amended_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  amended_by_name text NOT NULL,
  field_name text NOT NULL,
  previous_value_json jsonb NOT NULL DEFAULT 'null'::jsonb,
  new_value_json jsonb NOT NULL DEFAULT 'null'::jsonb,
  amendment_reason text NOT NULL CHECK (length(btrim(amendment_reason)) > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_amendments_encounter_time
  ON public.encounter_amendments (encounter_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_amendments_server_updated
  ON public.encounter_amendments (server_updated_at);

-- 5. Facility-Scoped Laboratory & Pharmacy Queues
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.lab_orders (
  id text PRIMARY KEY,
  legacy_uid text NULL UNIQUE,
  encounter_id text NULL REFERENCES public.encounters(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  patient_name text NOT NULL,
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  tests_summary text NOT NULL,
  status text NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Completed', 'Cancelled')),
  ordered_at timestamptz NOT NULL DEFAULT now(),
  display_created_at text NOT NULL,
  completed_at timestamptz NULL,
  completed_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_lab_orders_facility_status
  ON public.lab_orders (facility_id, status, ordered_at DESC);

CREATE INDEX IF NOT EXISTS idx_lab_orders_patient
  ON public.lab_orders (patient_id, ordered_at DESC);

CREATE INDEX IF NOT EXISTS idx_lab_orders_server_updated
  ON public.lab_orders (server_updated_at);

CREATE TABLE IF NOT EXISTS public.lab_order_items (
  id text PRIMARY KEY,
  lab_order_id text NOT NULL REFERENCES public.lab_orders(id) ON DELETE CASCADE,
  test_name text NOT NULL,
  result_status text NULL CHECK (result_status IN ('Negative', 'Positive', 'Recorded')),
  result_value text NULL,
  recorded_at timestamptz NULL
);

CREATE INDEX IF NOT EXISTS idx_lab_order_items_order
  ON public.lab_order_items (lab_order_id);

CREATE TABLE IF NOT EXISTS public.pharmacy_orders (
  id text PRIMARY KEY,
  legacy_uid text NULL UNIQUE,
  encounter_id text NULL REFERENCES public.encounters(id) ON DELETE CASCADE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  patient_name text NOT NULL,
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  target_recipient text NOT NULL DEFAULT 'patient'
    CHECK (target_recipient IN ('patient', 'mother', 'newborn')),
  meds_summary text NOT NULL,
  status text NOT NULL DEFAULT 'Pending'
    CHECK (status IN ('Pending', 'Completed', 'Cancelled')),
  ordered_at timestamptz NOT NULL DEFAULT now(),
  display_created_at text NOT NULL,
  dispensed_at timestamptz NULL,
  dispensed_by_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_pharm_orders_facility_status
  ON public.pharmacy_orders (facility_id, status, ordered_at DESC);

CREATE INDEX IF NOT EXISTS idx_pharm_orders_patient
  ON public.pharmacy_orders (patient_id, ordered_at DESC);

CREATE INDEX IF NOT EXISTS idx_pharm_orders_server_updated
  ON public.pharmacy_orders (server_updated_at);

CREATE TABLE IF NOT EXISTS public.encounter_medication_orders (
  id text PRIMARY KEY,
  pharmacy_order_id text NOT NULL REFERENCES public.pharmacy_orders(id) ON DELETE CASCADE,
  encounter_id text NULL REFERENCES public.encounters(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('catalogue', 'manual')),
  recipient text NOT NULL DEFAULT 'patient'
    CHECK (recipient IN ('patient', 'mother', 'newborn')),
  drug_name text NOT NULL,
  strength text NULL,
  dose text NULL,
  route text NULL,
  frequency text NULL,
  duration text NULL,
  quantity text NULL,
  instructions text NULL,
  display_label text NOT NULL,
  dispensing_status text NULL
    CHECK (dispensing_status IN ('Fully dispensed', 'Partially dispensed', 'Not available'))
);

CREATE INDEX IF NOT EXISTS idx_med_orders_pharmacy
  ON public.encounter_medication_orders (pharmacy_order_id);

CREATE INDEX IF NOT EXISTS idx_med_orders_encounter
  ON public.encounter_medication_orders (encounter_id)
  WHERE encounter_id IS NOT NULL;

-- 6. Registered-Facility Referrals (Independent of Longitudinal Record Access)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.referrals (
  id text PRIMARY KEY,
  referral_code text NOT NULL UNIQUE,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  patient_name text NOT NULL,
  origin_encounter_id text NULL REFERENCES public.encounters(id) ON DELETE SET NULL,
  from_facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  from_facility_name text NOT NULL,
  to_facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  to_facility_name text NOT NULL,
  reason text NOT NULL,
  urgency text NOT NULL CHECK (urgency IN ('Emergency', 'Urgent', 'Routine')),
  treatment_given text NOT NULL DEFAULT '',
  summary_lines_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'Queued'
    CHECK (status IN ('Queued', 'Delivered', 'Accepted', 'Completed')),
  display_time text NOT NULL,
  feedback text NOT NULL DEFAULT '',
  auto_accept_prompted boolean NOT NULL DEFAULT false,
  accepted_at text NULL,
  completed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_referrals_to_status
  ON public.referrals (to_facility_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_referrals_from_time
  ON public.referrals (from_facility_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_referrals_patient
  ON public.referrals (patient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_referrals_server_updated
  ON public.referrals (server_updated_at);

CREATE TABLE IF NOT EXISTS public.referral_clinical_snapshots (
  referral_id text PRIMARY KEY REFERENCES public.referrals(id) ON DELETE CASCADE,
  patient_short_id text NOT NULL,
  patient_name text NOT NULL,
  sex text NOT NULL,
  age_label text NOT NULL,
  blood_group text NOT NULL,
  allergies text NOT NULL,
  clinical_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Surveillance, Facility Health Metrics & Notifications
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.surveillance_notifications (
  id text PRIMARY KEY,
  disease text NOT NULL,
  onset_date text NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT now(),
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  lga_id text NOT NULL REFERENCES public.lgas(id) ON DELETE RESTRICT,
  state_id text NOT NULL REFERENCES public.states(id) ON DELETE RESTRICT,
  patient_id uuid NULL REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_label text NOT NULL,
  age_group text NOT NULL,
  sex text NOT NULL,
  symptoms_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  sample_taken text NOT NULL DEFAULT 'No',
  lab_result text NULL,
  case_classification text NOT NULL DEFAULT 'Suspected'
    CHECK (case_classification IN ('Suspected', 'Confirmed', 'Probable', 'Ruled Out')),
  investigation_status text NOT NULL DEFAULT 'Pending Investigation'
    CHECK (investigation_status IN ('Pending Investigation', 'Under Investigation', 'Sample Collected', 'Closed')),
  confirmation_status text NOT NULL DEFAULT 'Pending Lab'
    CHECK (confirmation_status IN ('Pending Lab', 'Confirmed Positive', 'Negative', 'Clinical Match')),
  is_new_alert boolean NOT NULL DEFAULT true,
  reported_by text NOT NULL,
  notes text NOT NULL DEFAULT '',
  is_sample_data boolean NOT NULL DEFAULT false,
  client_updated_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  sync_version bigint NOT NULL DEFAULT 1,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_surv_geo_status
  ON public.surveillance_notifications (state_id, lga_id, facility_id, investigation_status);

CREATE INDEX IF NOT EXISTS idx_surv_server_updated
  ON public.surveillance_notifications (server_updated_at);

CREATE TABLE IF NOT EXISTS public.surveillance_case_history (
  id text PRIMARY KEY,
  surveillance_id text NOT NULL
    REFERENCES public.surveillance_notifications(id) ON DELETE CASCADE,
  occurred_at text NOT NULL,
  actor_label text NOT NULL,
  action text NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_surv_history_case
  ON public.surveillance_case_history (surveillance_id);

CREATE TABLE IF NOT EXISTS public.case_notifications (
  id text PRIMARY KEY,
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE RESTRICT,
  patient_name text NOT NULL,
  facility_id text NOT NULL REFERENCES public.facilities(id) ON DELETE RESTRICT,
  disease text NOT NULL,
  onset_date text NOT NULL,
  symptoms_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  sample_taken text NOT NULL DEFAULT 'No',
  notes text NOT NULL DEFAULT '',
  display_time text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  server_updated_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_case_notifications_facility
  ON public.case_notifications (facility_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.facility_health_metrics (
  facility_id text PRIMARY KEY REFERENCES public.facilities(id) ON DELETE CASCADE,
  is_sample_data boolean NOT NULL DEFAULT false,
  period_label text NOT NULL,
  patients_registered integer NOT NULL DEFAULT 0 CHECK (patients_registered >= 0),
  clinical_encounters integer NOT NULL DEFAULT 0 CHECK (clinical_encounters >= 0),
  opd_visits integer NOT NULL DEFAULT 0 CHECK (opd_visits >= 0),
  anc_visits integer NOT NULL DEFAULT 0 CHECK (anc_visits >= 0),
  immunizations integer NOT NULL DEFAULT 0 CHECK (immunizations >= 0),
  maternal_health_visits integer NOT NULL DEFAULT 0 CHECK (maternal_health_visits >= 0),
  child_health_visits integer NOT NULL DEFAULT 0 CHECK (child_health_visits >= 0),
  deliveries integer NOT NULL DEFAULT 0 CHECK (deliveries >= 0),
  referrals_out integer NOT NULL DEFAULT 0 CHECK (referrals_out >= 0),
  referrals_in integer NOT NULL DEFAULT 0 CHECK (referrals_in >= 0),
  lab_tests integer NOT NULL DEFAULT 0 CHECK (lab_tests >= 0),
  pharmacy_dispensed integer NOT NULL DEFAULT 0 CHECK (pharmacy_dispensed >= 0),
  reporting_performance_pct numeric(5,2) NOT NULL DEFAULT 0
    CHECK (reporting_performance_pct >= 0 AND reporting_performance_pct <= 100),
  monthly_trend_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.notifications (
  id text PRIMARY KEY,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  kind text NOT NULL CHECK (kind IN ('lab', 'ph', 'ref')),
  patient_id uuid NOT NULL REFERENCES public.patients(id) ON DELETE CASCADE,
  patient_name text NOT NULL,
  encounter_id text NULL REFERENCES public.encounters(id) ON DELETE SET NULL,
  referral_id text NULL REFERENCES public.referrals(id) ON DELETE SET NULL,
  message text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  display_time text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_facility_read
  ON public.notifications (facility_id, is_read, created_at DESC);

-- 8. Share Logs, Immutable Audit Logs & Sync Idempotency Registry
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.share_logs (
  id text PRIMARY KEY,
  patient_id uuid NULL REFERENCES public.patients(id) ON DELETE SET NULL,
  patient_name text NOT NULL,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  channel text NOT NULL,
  target text NOT NULL,
  reason text NOT NULL,
  display_time text NOT NULL,
  shared_at timestamptz NOT NULL DEFAULT now(),
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_share_logs_patient_time
  ON public.share_logs (patient_id, shared_at DESC)
  WHERE patient_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id text PRIMARY KEY,
  actor_id text NULL REFERENCES public.user_accounts(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  facility_id text NULL REFERENCES public.facilities(id) ON DELETE SET NULL,
  action_type text NOT NULL,
  entity_table text NOT NULL,
  entity_id text NOT NULL,
  summary text NOT NULL,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  origin_device_id text NULL,
  idempotency_key text NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created
  ON public.audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_entity
  ON public.audit_logs (entity_table, entity_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.sync_idempotency_log (
  idempotency_key text PRIMARY KEY,
  entity_table text NOT NULL,
  entity_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('upsert', 'amend', 'status_transition', 'delete')),
  processed_at timestamptz NOT NULL DEFAULT now(),
  result_json jsonb NOT NULL DEFAULT '{}'::jsonb
);
