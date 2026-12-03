-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 002: Triggers & RPC Functions
-- Stage 3: Immutability Safeguards, Identity Reconciliation, Longitudinal Search,
--          and Incremental Sync Foundation
-- ============================================================================

-- 1. Server Timestamp & Sync Version Maintenance
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_bump_sync_metadata()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.server_updated_at := clock_timestamp();
    IF NEW.sync_version IS NULL OR NEW.sync_version < 1 THEN
      NEW.sync_version := 1;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    NEW.server_updated_at := clock_timestamp();
    NEW.sync_version := COALESCE(OLD.sync_version, 0) + 1;
    RETURN NEW;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl text;
  sync_tables text[] := ARRAY[
    'facilities',
    'user_accounts',
    'patients',
    'patient_sensitive_identifiers',
    'encounters',
    'lab_orders',
    'pharmacy_orders',
    'referrals',
    'surveillance_notifications'
  ];
BEGIN
  FOREACH tbl IN ARRAY sync_tables LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_bump_sync_metadata ON public.%I;', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_bump_sync_metadata
         BEFORE INSERT OR UPDATE ON public.%I
         FOR EACH ROW
         EXECUTE FUNCTION public.fn_bump_sync_metadata();',
      tbl
    );
  END LOOP;
END;
$$;

-- 2. Completed Clinical Encounter Immutability & Append-Only Enforcement
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_protect_completed_encounters()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Clinical encounters cannot be deleted. Encounter ID: %', OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.workflow_status = 'completed' THEN
    IF NEW.patient_id IS DISTINCT FROM OLD.patient_id
      OR NEW.facility_id IS DISTINCT FROM OLD.facility_id
      OR NEW.encounter_type IS DISTINCT FROM OLD.encounter_type
      OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
      OR NEW.display_time IS DISTINCT FROM OLD.display_time
      OR NEW.recorded_by_id IS DISTINCT FROM OLD.recorded_by_id
      OR NEW.recorded_by_name IS DISTINCT FROM OLD.recorded_by_name
      OR NEW.complaint IS DISTINCT FROM OLD.complaint
      OR NEW.labs_json IS DISTINCT FROM OLD.labs_json
      OR NEW.results_json IS DISTINCT FROM OLD.results_json
      OR NEW.diagnosis IS DISTINCT FROM OLD.diagnosis
      OR NEW.diagnosis_method IS DISTINCT FROM OLD.diagnosis_method
      OR NEW.rx_json IS DISTINCT FROM OLD.rx_json
      OR NEW.newborn_rx_json IS DISTINCT FROM OLD.newborn_rx_json
      OR NEW.rx_status_summary IS DISTINCT FROM OLD.rx_status_summary
      OR NEW.outcome IS DISTINCT FROM OLD.outcome
      OR NEW.notes IS DISTINCT FROM OLD.notes
      OR NEW.workflow_status IS DISTINCT FROM OLD.workflow_status
      OR NEW.stage IS DISTINCT FROM OLD.stage
      OR NEW.bypass_reason IS DISTINCT FROM OLD.bypass_reason
      OR NEW.clinical_details_json IS DISTINCT FROM OLD.clinical_details_json
      OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    THEN
      RAISE EXCEPTION
        'Completed clinical encounter % is immutable. Submit corrections via public.amend_completed_encounter().',
        OLD.id
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_completed_encounters ON public.encounters;
CREATE TRIGGER trg_protect_completed_encounters
  BEFORE UPDATE OR DELETE ON public.encounters
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_protect_completed_encounters();

-- Append-only guard for amendments, audit logs, and ID reconciliation history
CREATE OR REPLACE FUNCTION public.fn_block_append_only_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  RAISE EXCEPTION 'Table %.% is append-only; % operations are prohibited.',
    TG_TABLE_SCHEMA, TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_append_only_encounter_amendments ON public.encounter_amendments;
CREATE TRIGGER trg_append_only_encounter_amendments
  BEFORE UPDATE OR DELETE ON public.encounter_amendments
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_block_append_only_mutation();

DROP TRIGGER IF EXISTS trg_append_only_audit_logs ON public.audit_logs;
CREATE TRIGGER trg_append_only_audit_logs
  BEFORE UPDATE OR DELETE ON public.audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_block_append_only_mutation();

DROP TRIGGER IF EXISTS trg_append_only_patient_reconciliations ON public.patient_id_reconciliations;
CREATE TRIGGER trg_append_only_patient_reconciliations
  BEFORE UPDATE OR DELETE ON public.patient_id_reconciliations
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_block_append_only_mutation();

-- 3. Monotonic Referral Status Guard
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_enforce_monotonic_referral_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  old_rank integer;
  new_rank integer;
BEGIN
  old_rank := CASE OLD.status
    WHEN 'Queued' THEN 1
    WHEN 'Delivered' THEN 2
    WHEN 'Accepted' THEN 3
    WHEN 'Completed' THEN 4
    ELSE 0
  END;
  new_rank := CASE NEW.status
    WHEN 'Queued' THEN 1
    WHEN 'Delivered' THEN 2
    WHEN 'Accepted' THEN 3
    WHEN 'Completed' THEN 4
    ELSE 0
  END;

  IF new_rank < old_rank THEN
    RAISE EXCEPTION 'Referral % status cannot transition backward from % to %.',
      OLD.id, OLD.status, NEW.status
      USING ERRCODE = '22000';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_referrals_monotonic_status ON public.referrals;
CREATE TRIGGER trg_referrals_monotonic_status
  BEFORE UPDATE OF status ON public.referrals
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_enforce_monotonic_referral_status();

-- 4. Digital Health ID Allocation & Reconciliation RPCs
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.allocate_confirmed_short_id()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  candidate text;
  next_val bigint;
  low_n integer;
BEGIN
  -- Attempt sequence-backed allocation in 10000..999999
  LOOP
    BEGIN
      next_val := nextval('public.digital_health_id_seq');
      candidate := next_val::text;
      IF NOT EXISTS (
        SELECT 1
        FROM public.patients p
        WHERE p.short_id = candidate
          AND p.short_id_status = 'confirmed'
          AND p.deleted_at IS NULL
      ) THEN
        RETURN candidate;
      END IF;
    EXCEPTION
      WHEN object_not_in_prerequisite_state OR numeric_value_out_of_range THEN
        EXIT;
    END;
  END LOOP;

  -- Fallback scan through 00000..09999 if 10000..999999 sequence reached ceiling
  FOR low_n IN 0..9999 LOOP
    candidate := lpad(low_n::text, 5, '0');
    IF NOT EXISTS (
      SELECT 1
      FROM public.patients p
      WHERE p.short_id = candidate
        AND p.short_id_status = 'confirmed'
        AND p.deleted_at IS NULL
    ) THEN
      RETURN candidate;
    END IF;
  END LOOP;

  -- Final safety scan across 100000..999999
  FOR low_n IN 100000..999999 LOOP
    candidate := low_n::text;
    IF NOT EXISTS (
      SELECT 1
      FROM public.patients p
      WHERE p.short_id = candidate
        AND p.short_id_status = 'confirmed'
        AND p.deleted_at IS NULL
    ) THEN
      RETURN candidate;
    END IF;
  END LOOP;

  RAISE EXCEPTION 'Exhausted MaKSET Digital Health ID pool'
    USING ERRCODE = '54000';
END;
$$;

CREATE OR REPLACE FUNCTION public.reconcile_patient_identity(
  p_patient_id uuid,
  p_provisional_short_id text,
  p_origin_device_id text DEFAULT NULL
)
RETURNS TABLE (
  patient_id uuid,
  previous_short_id text,
  confirmed_short_id text,
  was_reassigned boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.patients%ROWTYPE;
  v_clean_provisional text;
  v_confirmed text;
  v_reassigned boolean := false;
BEGIN
  IF p_patient_id IS NULL THEN
    RAISE EXCEPTION 'p_patient_id is required' USING ERRCODE = '22023';
  END IF;

  v_clean_provisional := btrim(coalesce(p_provisional_short_id, ''));
  IF v_clean_provisional !~ '^[0-9]{5,6}$' THEN
    RAISE EXCEPTION 'Invalid Digital Health ID format: %', p_provisional_short_id
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.patients p
  WHERE p.id = p_patient_id
    AND p.deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Patient record % not found', p_patient_id
      USING ERRCODE = 'P0002';
  END IF;

  -- Already confirmed on server: idempotent return
  IF v_existing.short_id_status = 'confirmed' THEN
    RETURN QUERY SELECT
      v_existing.id,
      v_clean_provisional,
      v_existing.short_id,
      (v_existing.short_id <> v_clean_provisional);
    RETURN;
  END IF;

  -- Serialize allocation checks per candidate short_id across concurrent syncs
  PERFORM pg_advisory_xact_lock(hashtext('makset_short_id:' || v_clean_provisional));

  IF NOT EXISTS (
    SELECT 1
    FROM public.patients p
    WHERE p.short_id = v_clean_provisional
      AND p.short_id_status = 'confirmed'
      AND p.deleted_at IS NULL
      AND p.id <> p_patient_id
  ) THEN
    v_confirmed := v_clean_provisional;
    v_reassigned := false;
  ELSE
    v_confirmed := public.allocate_confirmed_short_id();
    v_reassigned := true;
  END IF;

  UPDATE public.patients
     SET short_id = v_confirmed,
         short_id_status = 'confirmed'
   WHERE id = p_patient_id;

  IF v_reassigned THEN
    INSERT INTO public.patient_id_reconciliations (
      patient_id,
      provisional_short_id,
      confirmed_short_id,
      origin_device_id
    )
    VALUES (
      p_patient_id,
      v_clean_provisional,
      v_confirmed,
      coalesce(p_origin_device_id, v_existing.origin_device_id)
    )
    ON CONFLICT (patient_id, provisional_short_id, confirmed_short_id) DO NOTHING;
  END IF;

  RETURN QUERY SELECT
    p_patient_id,
    v_clean_provisional,
    v_confirmed,
    v_reassigned;
END;
$$;

-- 5. Longitudinal Patient Search & Full Chart Retrieval RPCs
-- ----------------------------------------------------------------------------
-- Accessible across ALL participating MaKSET facilities (never filtered by
-- origin_facility_id and independent of referrals). Returns only nin_masked.

CREATE OR REPLACE FUNCTION public.search_longitudinal_patients(
  p_query text,
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  legacy_patient_code text,
  short_id text,
  short_id_status text,
  origin_facility_id text,
  origin_facility_name text,
  linked_mother_id uuid,
  full_name text,
  sex text,
  age_label text,
  dob text,
  phone text,
  ward text,
  address text,
  allergies text,
  blood_group text,
  id_verified text,
  nin_verification_status text,
  nin_masked text,
  server_updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_query text := btrim(coalesce(p_query, ''));
  v_like text;
  v_safe_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_safe_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  v_like := '%' || replace(replace(replace(v_query, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  RETURN QUERY
  SELECT
    p.id,
    p.legacy_patient_code,
    p.short_id,
    p.short_id_status,
    p.origin_facility_id,
    f.name AS origin_facility_name,
    p.linked_mother_id,
    p.full_name,
    p.sex,
    p.age_label,
    p.dob,
    p.phone,
    p.ward,
    p.address,
    p.allergies,
    p.blood_group,
    p.id_verified,
    p.nin_verification_status,
    s.nin_masked,
    p.server_updated_at
  FROM public.patients p
  LEFT JOIN public.facilities f
    ON f.id = p.origin_facility_id
  LEFT JOIN public.patient_sensitive_identifiers s
    ON s.patient_id = p.id
  WHERE p.deleted_at IS NULL
    AND (
      v_query = ''
      OR p.short_id = v_query
      OR p.short_id ILIKE v_like ESCAPE '\'
      OR p.id::text = v_query
      OR coalesce(p.legacy_patient_code, '') ILIKE v_like ESCAPE '\'
      OR p.full_name ILIKE v_like ESCAPE '\'
      OR coalesce(p.phone, '') ILIKE v_like ESCAPE '\'
    )
  ORDER BY
    CASE WHEN p.short_id = v_query THEN 0
         WHEN p.id::text = v_query THEN 0
         WHEN lower(coalesce(p.legacy_patient_code, '')) = lower(v_query) THEN 0
         WHEN lower(p.full_name) LIKE lower(v_query) || '%' THEN 1
         ELSE 2
    END,
    p.full_name ASC
  LIMIT v_safe_limit
  OFFSET v_safe_offset;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_patient_longitudinal_record(
  p_patient_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_patient jsonb;
  v_encounters jsonb;
  v_amendments jsonb;
  v_immunizations jsonb;
  v_referrals jsonb;
BEGIN
  IF p_patient_id IS NULL THEN
    RAISE EXCEPTION 'p_patient_id is required' USING ERRCODE = '22023';
  END IF;

  SELECT to_jsonb(row_data) INTO v_patient
  FROM (
    SELECT
      p.id,
      p.legacy_patient_code,
      p.short_id,
      p.short_id_status,
      p.origin_facility_id,
      f.name AS origin_facility_name,
      p.linked_mother_id,
      p.full_name,
      p.sex,
      p.age_label,
      p.dob,
      p.phone,
      p.ward,
      p.address,
      p.allergies,
      p.blood_group,
      p.id_verified,
      p.nin_verification_status,
      s.nin_masked,
      s.nin_updated_at,
      p.created_at,
      p.server_updated_at,
      p.sync_version
    FROM public.patients p
    LEFT JOIN public.facilities f
      ON f.id = p.origin_facility_id
    LEFT JOIN public.patient_sensitive_identifiers s
      ON s.patient_id = p.id
    WHERE p.id = p_patient_id
      AND p.deleted_at IS NULL
  ) AS row_data;

  IF v_patient IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT coalesce(jsonb_agg(enc_row ORDER BY enc_row.occurred_at ASC), '[]'::jsonb)
  INTO v_encounters
  FROM (
    SELECT
      e.id,
      e.legacy_uid,
      e.patient_id,
      e.facility_id,
      f.name AS facility_name,
      f.lga_name,
      f.state_name,
      e.encounter_type,
      e.occurred_at,
      e.display_time,
      e.recorded_by_id,
      e.recorded_by_name,
      e.complaint,
      e.labs_json,
      e.results_json,
      e.diagnosis,
      e.diagnosis_method,
      e.rx_json,
      e.newborn_rx_json,
      e.rx_status_summary,
      e.outcome,
      e.notes,
      e.workflow_status,
      e.stage,
      e.bypass_reason,
      e.clinical_details_json,
      e.server_updated_at,
      e.sync_version
    FROM public.encounters e
    JOIN public.facilities f
      ON f.id = e.facility_id
    WHERE e.patient_id = p_patient_id
      AND e.deleted_at IS NULL
  ) AS enc_row;

  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.created_at ASC), '[]'::jsonb)
  INTO v_amendments
  FROM public.encounter_amendments a
  JOIN public.encounters e
    ON e.id = a.encounter_id
  WHERE e.patient_id = p_patient_id
    AND e.deleted_at IS NULL;

  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.administered_at ASC), '[]'::jsonb)
  INTO v_immunizations
  FROM public.encounter_immunizations i
  WHERE i.patient_id = p_patient_id;

  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_referrals
  FROM public.referrals r
  WHERE r.patient_id = p_patient_id;

  RETURN jsonb_build_object(
    'patient', v_patient,
    'encounters', v_encounters,
    'amendments', v_amendments,
    'immunizations', v_immunizations,
    'referrals', v_referrals
  );
END;
$$;

-- 6. Append-Only Completed Encounter Amendment RPC
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.amend_completed_encounter(
  p_encounter_id text,
  p_amended_by_id text,
  p_amended_by_name text,
  p_facility_id text,
  p_field_name text,
  p_previous_value jsonb,
  p_new_value jsonb,
  p_amendment_reason text,
  p_origin_device_id text DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS public.encounter_amendments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_reason text := btrim(coalesce(p_amendment_reason, ''));
  v_enc public.encounters%ROWTYPE;
  v_existing public.encounter_amendments%ROWTYPE;
  v_inserted public.encounter_amendments%ROWTYPE;
  v_idem text := nullif(btrim(coalesce(p_idempotency_key, '')), '');
BEGIN
  IF v_reason = '' THEN
    RAISE EXCEPTION 'amendment_reason is required for clinical corrections.'
      USING ERRCODE = '22023';
  END IF;

  IF btrim(coalesce(p_field_name, '')) = '' THEN
    RAISE EXCEPTION 'field_name is required.'
      USING ERRCODE = '22023';
  END IF;

  IF v_idem IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.encounter_amendments
    WHERE idempotency_key = v_idem
    LIMIT 1;

    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  SELECT * INTO v_enc
  FROM public.encounters
  WHERE id = p_encounter_id
    AND deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Encounter % not found.', p_encounter_id
      USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.encounter_amendments (
    encounter_id,
    facility_id,
    amended_by_id,
    amended_by_name,
    field_name,
    previous_value_json,
    new_value_json,
    amendment_reason,
    origin_device_id,
    idempotency_key
  )
  VALUES (
    p_encounter_id,
    p_facility_id,
    p_amended_by_id,
    p_amended_by_name,
    btrim(p_field_name),
    coalesce(p_previous_value, 'null'::jsonb),
    coalesce(p_new_value, 'null'::jsonb),
    v_reason,
    p_origin_device_id,
    v_idem
  )
  RETURNING * INTO v_inserted;

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_name,
    facility_id,
    action_type,
    entity_table,
    entity_id,
    summary,
    metadata_json,
    origin_device_id,
    idempotency_key
  )
  VALUES (
    gen_random_uuid()::text,
    p_amended_by_id,
    p_amended_by_name,
    p_facility_id,
    'AMEND_CLINICAL_ENCOUNTER',
    'encounters',
    p_encounter_id,
    format('%s amended %s on encounter %s: %s', p_amended_by_name, p_field_name, p_encounter_id, v_reason),
    jsonb_build_object(
      'amendment_id', v_inserted.id,
      'field_name', p_field_name
    ),
    p_origin_device_id,
    CASE WHEN v_idem IS NOT NULL THEN v_idem || ':audit' ELSE NULL END
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN v_inserted;
END;
$$;

-- 7. Incremental Synchronisation Pull & Idempotency Helper RPCs
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.register_sync_idempotency(
  p_idempotency_key text,
  p_entity_table text,
  p_entity_id text,
  p_operation text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_inserted_key text;
BEGIN
  IF btrim(coalesce(p_idempotency_key, '')) = '' THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.sync_idempotency_log (
    idempotency_key,
    entity_table,
    entity_id,
    operation
  )
  VALUES (
    p_idempotency_key,
    p_entity_table,
    p_entity_id,
    p_operation
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING idempotency_key INTO v_inserted_key;

  -- Returns TRUE when this is the first processing of the idempotency_key,
  -- FALSE when already processed (caller should treat as safe idempotent replay).
  RETURN v_inserted_key IS NOT NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.pull_incremental_changes(
  p_cursor timestamptz DEFAULT '1970-01-01T00:00:00Z'::timestamptz,
  p_facility_id text DEFAULT NULL,
  p_limit integer DEFAULT 200
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_cursor timestamptz := coalesce(p_cursor, '1970-01-01T00:00:00Z'::timestamptz);
  v_limit integer := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_next_cursor timestamptz := v_cursor;
  v_facilities jsonb;
  v_patients jsonb;
  v_encounters jsonb;
  v_amendments jsonb;
  v_immunizations jsonb;
  v_lab_orders jsonb;
  v_pharmacy_orders jsonb;
  v_referrals jsonb;
  v_surveillance jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.server_updated_at ASC), '[]'::jsonb)
  INTO v_facilities
  FROM (
    SELECT *
    FROM public.facilities
    WHERE server_updated_at > v_cursor
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) f;

  -- Longitudinal patients & encounters are pulled globally across participating facilities
  SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.server_updated_at ASC), '[]'::jsonb)
  INTO v_patients
  FROM (
    SELECT
      pt.*,
      s.nin_masked,
      s.nin_updated_at
    FROM public.patients pt
    LEFT JOIN public.patient_sensitive_identifiers s
      ON s.patient_id = pt.id
    WHERE pt.server_updated_at > v_cursor
    ORDER BY pt.server_updated_at ASC
    LIMIT v_limit
  ) p;

  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.server_updated_at ASC), '[]'::jsonb)
  INTO v_encounters
  FROM (
    SELECT *
    FROM public.encounters
    WHERE server_updated_at > v_cursor
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) e;

  SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.server_updated_at ASC), '[]'::jsonb)
  INTO v_amendments
  FROM (
    SELECT *
    FROM public.encounter_amendments
    WHERE server_updated_at > v_cursor
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) a;

  SELECT coalesce(jsonb_agg(to_jsonb(i) ORDER BY i.server_updated_at ASC), '[]'::jsonb)
  INTO v_immunizations
  FROM (
    SELECT *
    FROM public.encounter_immunizations
    WHERE server_updated_at > v_cursor
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) i;

  -- Facility-scoped laboratory & pharmacy queues
  SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.server_updated_at ASC), '[]'::jsonb)
  INTO v_lab_orders
  FROM (
    SELECT *
    FROM public.lab_orders
    WHERE server_updated_at > v_cursor
      AND (p_facility_id IS NULL OR facility_id = p_facility_id)
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) l;

  SELECT coalesce(jsonb_agg(to_jsonb(ph) ORDER BY ph.server_updated_at ASC), '[]'::jsonb)
  INTO v_pharmacy_orders
  FROM (
    SELECT *
    FROM public.pharmacy_orders
    WHERE server_updated_at > v_cursor
      AND (p_facility_id IS NULL OR facility_id = p_facility_id)
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) ph;

  -- Referrals scoped to sending or receiving facility when p_facility_id is provided
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.server_updated_at ASC), '[]'::jsonb)
  INTO v_referrals
  FROM (
    SELECT *
    FROM public.referrals
    WHERE server_updated_at > v_cursor
      AND (p_facility_id IS NULL OR from_facility_id = p_facility_id OR to_facility_id = p_facility_id)
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) r;

  SELECT coalesce(jsonb_agg(to_jsonb(sv) ORDER BY sv.server_updated_at ASC), '[]'::jsonb)
  INTO v_surveillance
  FROM (
    SELECT *
    FROM public.surveillance_notifications
    WHERE server_updated_at > v_cursor
      AND (p_facility_id IS NULL OR facility_id = p_facility_id)
    ORDER BY server_updated_at ASC
    LIMIT v_limit
  ) sv;

  SELECT greatest(
    v_cursor,
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_facilities) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_patients) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_encounters) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_amendments) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_immunizations) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_lab_orders) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_pharmacy_orders) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_referrals) x), v_cursor),
    coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_surveillance) x), v_cursor)
  ) INTO v_next_cursor;

  RETURN jsonb_build_object(
    'cursor_used', v_cursor,
    'next_cursor', v_next_cursor,
    'facilities', v_facilities,
    'patients', v_patients,
    'encounters', v_encounters,
    'encounter_amendments', v_amendments,
    'encounter_immunizations', v_immunizations,
    'lab_orders', v_lab_orders,
    'pharmacy_orders', v_pharmacy_orders,
    'referrals', v_referrals,
    'surveillance_notifications', v_surveillance
  );
END;
$$;
