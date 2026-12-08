-- MaKSET Migration: Cross-Facility NIN Blind-Hash Lookup & Sensitive NIN Clear RPCs
-- Ensures cross-facility NIN uniqueness checks never expose nin_ciphertext or nin_blind_hash,
-- and provides audited clearing when resolving offline duplicate-NIN conflicts.

CREATE OR REPLACE FUNCTION public.find_patient_by_nin_blind_hash(
  p_patient_id uuid DEFAULT NULL,
  p_nin_blind_hash text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hash text;
  v_match record;
BEGIN
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('patients')) THEN
    RAISE EXCEPTION 'Clinical staff permission required for patient NIN lookup'
      USING ERRCODE = '42501';
  END IF;

  v_hash := nullif(btrim(coalesce(p_nin_blind_hash, '')), '');
  IF v_hash IS NULL OR char_length(v_hash) < 16 THEN
    RETURN jsonb_build_object(
      'conflict', false,
      'match', null
    );
  END IF;

  SELECT
    p.id,
    p.short_id,
    p.short_id_status,
    p.full_name,
    p.sex,
    p.age_label,
    p.origin_facility_id,
    COALESCE(f.name, 'Registered MaKSET Facility') AS origin_facility_name,
    s.nin_masked
  INTO v_match
  FROM public.patient_sensitive_identifiers s
  JOIN public.patients p ON p.id = s.patient_id
  LEFT JOIN public.facilities f ON f.id = p.origin_facility_id
  WHERE s.nin_blind_hash = v_hash
    AND p.deleted_at IS NULL
    AND (p_patient_id IS NULL OR p.id <> p_patient_id)
  ORDER BY p.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'conflict', false,
      'match', null
    );
  END IF;

  RETURN jsonb_build_object(
    'conflict', true,
    'match', jsonb_build_object(
      'id', v_match.id,
      'shortId', v_match.short_id,
      'shortIdStatus', v_match.short_id_status,
      'fullName', v_match.full_name,
      'sex', v_match.sex,
      'ageLabel', v_match.age_label,
      'originFacilityId', v_match.origin_facility_id,
      'originFacilityName', v_match.origin_facility_name,
      'ninMasked', v_match.nin_masked
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.find_patient_by_nin_blind_hash(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.find_patient_by_nin_blind_hash(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_patient_sensitive_nin(
  p_patient_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id text;
  v_actor_name text;
  v_actor_fac uuid;
  v_now timestamptz := now();
BEGIN
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('patients')) THEN
    RAISE EXCEPTION 'Clinical staff permission required to clear patient NIN'
      USING ERRCODE = '42501';
  END IF;

  IF p_patient_id IS NULL OR NOT public.fn_can_access_patient(p_patient_id) THEN
    RAISE EXCEPTION 'Cannot access target patient record'
      USING ERRCODE = '42501';
  END IF;

  SELECT id, full_name, assigned_facility_id
    INTO v_actor_id, v_actor_name, v_actor_fac
  FROM public.user_accounts
  WHERE auth_user_id = auth.uid()
    AND deleted_at IS NULL
  LIMIT 1;

  DELETE FROM public.patient_sensitive_identifiers
  WHERE patient_id = p_patient_id;

  UPDATE public.patients
     SET id_verified = NULL,
         nin_verification_status = 'unverified',
         server_updated_at = v_now
   WHERE id = p_patient_id
     AND deleted_at IS NULL;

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
    created_at
  ) VALUES (
    gen_random_uuid(),
    v_actor_id,
    COALESCE(v_actor_name, 'Clinical Staff'),
    v_actor_fac,
    'CLEAR_CONFLICTED_PATIENT_NIN',
    'patients',
    p_patient_id::text,
    COALESCE(v_actor_name, 'Clinical Staff') || ' cleared duplicate/unlinked NIN from patient ' || p_patient_id::text,
    jsonb_build_object('patient_id', p_patient_id),
    v_now
  );

  RETURN jsonb_build_object('ok', true, 'patientId', p_patient_id);
END;
$$;

REVOKE ALL ON FUNCTION public.clear_patient_sensitive_nin(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_patient_sensitive_nin(uuid) TO authenticated;
