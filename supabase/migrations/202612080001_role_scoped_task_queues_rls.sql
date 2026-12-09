-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 007: Role-Scoped Lab & Pharmacy Queues
-- ============================================================================
-- Enforces strict server-side separation of duties for Laboratory & Pharmacy queues:
--   1. Laboratory staff (`lab` + perm_laboratory):
--        - SELECT & UPDATE `lab_orders` and `lab_order_items` at own facility.
--        - ZERO access (no SELECT, INSERT, or UPDATE) to `pharmacy_orders` or
--          `encounter_medication_orders`.
--   2. Pharmacy staff (`pharm` + perm_pharmacy):
--        - SELECT & UPDATE `pharmacy_orders` and `encounter_medication_orders`
--          at own facility.
--        - ZERO access (no SELECT, INSERT, or UPDATE) to `lab_orders` or
--          `lab_order_items`.
--   3. Clinicians (`oc`, `nurse`, `asst` + perm_clinical_encounters):
--        - `lab_orders` & `lab_order_items`: SELECT (read-only Lab Queue visibility)
--          and INSERT (pending orders only, no pre-filled results). ZERO UPDATE.
--        - `pharmacy_orders` & `encounter_medication_orders`: INSERT only
--          (pending orders only, no pre-filled dispensing status). ZERO SELECT
--          (pharmacy queue hidden in API, sync pull, and Realtime) and ZERO UPDATE.
-- ============================================================================

-- 1. Role-Specific Queue Authorization Helpers (SECURITY DEFINER, RLS-safe)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_can_fulfill_lab()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (
    public.fn_is_active_clinical_staff()
    AND public.fn_current_role() = 'lab'
    AND public.fn_has_permission('laboratory')
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_can_fulfill_pharmacy()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (
    public.fn_is_active_clinical_staff()
    AND public.fn_current_role() = 'pharm'
    AND public.fn_has_permission('pharmacy')
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_can_order_clinical_tasks()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT (
    public.fn_is_active_clinical_staff()
    AND public.fn_current_role() IN ('oc', 'nurse', 'asst')
    AND public.fn_has_permission('clinical_encounters')
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_lab_order_in_current_facility(p_order_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.lab_orders lo
    WHERE lo.id = p_order_id
      AND lo.facility_id = public.fn_current_facility_id()
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_pharmacy_order_in_current_facility(p_order_id text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.pharmacy_orders po
    WHERE po.id = p_order_id
      AND po.facility_id = public.fn_current_facility_id()
  );
$$;

REVOKE ALL ON FUNCTION public.fn_can_fulfill_lab() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_can_fulfill_pharmacy() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_can_order_clinical_tasks() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_lab_order_in_current_facility(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.fn_pharmacy_order_in_current_facility(text) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.fn_can_fulfill_lab() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_can_fulfill_pharmacy() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_can_order_clinical_tasks() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_lab_order_in_current_facility(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_pharmacy_order_in_current_facility(text) TO authenticated;

-- 2. Align Existing Staff Permission Flags with Role Separation
-- ----------------------------------------------------------------------------

UPDATE public.user_accounts
   SET perm_laboratory = false,
       perm_pharmacy = false
 WHERE role IN ('oc', 'nurse', 'asst')
   AND (perm_laboratory = true OR perm_pharmacy = true);

UPDATE public.user_accounts
   SET perm_pharmacy = false
 WHERE role = 'lab'
   AND perm_pharmacy = true;

UPDATE public.user_accounts
   SET perm_laboratory = false
 WHERE role = 'pharm'
   AND perm_laboratory = true;

-- 3. Tighten Open-Encounter Updates to Match Role Separation
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS encounters_update_open_facility ON public.encounters;
CREATE POLICY encounters_update_open_facility
  ON public.encounters FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND workflow_status = 'open'
    AND public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_can_order_clinical_tasks()
      OR public.fn_can_fulfill_lab()
      OR public.fn_can_fulfill_pharmacy()
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_can_order_clinical_tasks()
      OR public.fn_can_fulfill_lab()
      OR public.fn_can_fulfill_pharmacy()
    )
  );

-- 4. [14] lab_orders — Clinicians Read & Insert Pending Only; Lab Staff Read & Fulfill
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS lab_orders_facility_scoped ON public.lab_orders;
DROP POLICY IF EXISTS lab_orders_select_scoped ON public.lab_orders;
DROP POLICY IF EXISTS lab_orders_insert_clinician ON public.lab_orders;
DROP POLICY IF EXISTS lab_orders_update_lab_only ON public.lab_orders;

CREATE POLICY lab_orders_select_scoped
  ON public.lab_orders FOR SELECT TO authenticated
  USING (
    facility_id = public.fn_current_facility_id()
    AND (
      public.fn_can_fulfill_lab()
      OR public.fn_can_order_clinical_tasks()
    )
  );

CREATE POLICY lab_orders_insert_clinician
  ON public.lab_orders FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_can_order_clinical_tasks()
    AND facility_id = public.fn_current_facility_id()
    AND status = 'Pending'
    AND completed_at IS NULL
    AND completed_by_id IS NULL
  );

CREATE POLICY lab_orders_update_lab_only
  ON public.lab_orders FOR UPDATE TO authenticated
  USING (
    public.fn_can_fulfill_lab()
    AND facility_id = public.fn_current_facility_id()
  )
  WITH CHECK (
    public.fn_can_fulfill_lab()
    AND facility_id = public.fn_current_facility_id()
  );

-- 5. [15] lab_order_items — Clinicians Read & Insert Blank Tests; Lab Staff Record Values
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS lab_order_items_facility_scoped ON public.lab_order_items;
DROP POLICY IF EXISTS lab_order_items_select_scoped ON public.lab_order_items;
DROP POLICY IF EXISTS lab_order_items_insert_clinician ON public.lab_order_items;
DROP POLICY IF EXISTS lab_order_items_update_lab_only ON public.lab_order_items;

CREATE POLICY lab_order_items_select_scoped
  ON public.lab_order_items FOR SELECT TO authenticated
  USING (
    (
      public.fn_can_fulfill_lab()
      OR public.fn_can_order_clinical_tasks()
    )
    AND public.fn_lab_order_in_current_facility(lab_order_id)
  );

CREATE POLICY lab_order_items_insert_clinician
  ON public.lab_order_items FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_can_order_clinical_tasks()
    AND public.fn_lab_order_in_current_facility(lab_order_id)
    AND result_status IS NULL
    AND result_value IS NULL
    AND recorded_at IS NULL
  );

CREATE POLICY lab_order_items_update_lab_only
  ON public.lab_order_items FOR UPDATE TO authenticated
  USING (
    public.fn_can_fulfill_lab()
    AND public.fn_lab_order_in_current_facility(lab_order_id)
  )
  WITH CHECK (
    public.fn_can_fulfill_lab()
    AND public.fn_lab_order_in_current_facility(lab_order_id)
  );

-- 6. [16] pharmacy_orders — Clinicians Insert Pending Only; Pharmacy Staff Read & Dispense
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS pharmacy_orders_facility_scoped ON public.pharmacy_orders;
DROP POLICY IF EXISTS pharmacy_orders_select_pharm_only ON public.pharmacy_orders;
DROP POLICY IF EXISTS pharmacy_orders_insert_clinician ON public.pharmacy_orders;
DROP POLICY IF EXISTS pharmacy_orders_update_pharm_only ON public.pharmacy_orders;

CREATE POLICY pharmacy_orders_select_pharm_only
  ON public.pharmacy_orders FOR SELECT TO authenticated
  USING (
    public.fn_can_fulfill_pharmacy()
    AND facility_id = public.fn_current_facility_id()
  );

CREATE POLICY pharmacy_orders_insert_clinician
  ON public.pharmacy_orders FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_can_order_clinical_tasks()
    AND facility_id = public.fn_current_facility_id()
    AND status = 'Pending'
    AND dispensed_at IS NULL
    AND dispensed_by_id IS NULL
  );

CREATE POLICY pharmacy_orders_update_pharm_only
  ON public.pharmacy_orders FOR UPDATE TO authenticated
  USING (
    public.fn_can_fulfill_pharmacy()
    AND facility_id = public.fn_current_facility_id()
  )
  WITH CHECK (
    public.fn_can_fulfill_pharmacy()
    AND facility_id = public.fn_current_facility_id()
  );

-- 7. [17] encounter_medication_orders — Clinicians Insert Only; Pharmacy Staff Read & Dispense
-- ----------------------------------------------------------------------------

DROP POLICY IF EXISTS encounter_medication_orders_facility_scoped ON public.encounter_medication_orders;
DROP POLICY IF EXISTS encounter_medication_orders_select_pharm_only ON public.encounter_medication_orders;
DROP POLICY IF EXISTS encounter_medication_orders_insert_clinician ON public.encounter_medication_orders;
DROP POLICY IF EXISTS encounter_medication_orders_update_pharm_only ON public.encounter_medication_orders;

CREATE POLICY encounter_medication_orders_select_pharm_only
  ON public.encounter_medication_orders FOR SELECT TO authenticated
  USING (
    public.fn_can_fulfill_pharmacy()
    AND public.fn_pharmacy_order_in_current_facility(pharmacy_order_id)
  );

CREATE POLICY encounter_medication_orders_insert_clinician
  ON public.encounter_medication_orders FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_can_order_clinical_tasks()
    AND public.fn_pharmacy_order_in_current_facility(pharmacy_order_id)
    AND dispensing_status IS NULL
  );

CREATE POLICY encounter_medication_orders_update_pharm_only
  ON public.encounter_medication_orders FOR UPDATE TO authenticated
  USING (
    public.fn_can_fulfill_pharmacy()
    AND public.fn_pharmacy_order_in_current_facility(pharmacy_order_id)
  )
  WITH CHECK (
    public.fn_can_fulfill_pharmacy()
    AND public.fn_pharmacy_order_in_current_facility(pharmacy_order_id)
  );

-- 8. Update pull_incremental_changes RPC to Enforce Queue Isolation on Sync Pull
-- ----------------------------------------------------------------------------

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
  v_role text := public.fn_current_role();
  v_is_clinical boolean := public.fn_is_active_clinical_staff();
  v_state_id text := public.fn_current_state_id();
  v_lga_id text := public.fn_current_lga_id();
  v_fac_id text := public.fn_current_facility_id();
  v_can_read_longitudinal boolean := (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
    )
  );
  v_facilities jsonb := '[]'::jsonb;
  v_patients jsonb := '[]'::jsonb;
  v_encounters jsonb := '[]'::jsonb;
  v_amendments jsonb := '[]'::jsonb;
  v_immunizations jsonb := '[]'::jsonb;
  v_lab_orders jsonb := '[]'::jsonb;
  v_pharmacy_orders jsonb := '[]'::jsonb;
  v_referrals jsonb := '[]'::jsonb;
  v_surveillance jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.fn_is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized incremental sync pull.'
      USING ERRCODE = '42501';
  END IF;

  -- Facilities scoped by role/jurisdiction (clinical staff see all participating facilities)
  SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.server_updated_at ASC), '[]'::jsonb)
  INTO v_facilities
  FROM (
    SELECT *
    FROM public.facilities fac
    WHERE fac.server_updated_at > v_cursor
      AND (
        v_is_clinical
        OR v_role IN ('supreme_admin', 'fmoh_admin', 'ncdc_admin')
        OR (v_role = 'state_admin' AND fac.state_id = v_state_id)
        OR (v_role = 'lga_admin' AND fac.lga_id = v_lga_id)
        OR (v_role = 'facility_admin' AND fac.id = v_fac_id)
      )
    ORDER BY fac.server_updated_at ASC
    LIMIT v_limit
  ) f;

  -- Longitudinal clinical data: authorized clinical staff ONLY (never non-clinical admins)
  IF v_can_read_longitudinal THEN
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
  END IF;

  -- Facility-scoped Laboratory Queue: Laboratory staff + clinicians (read-only view), NEVER Pharmacy staff
  IF public.fn_can_fulfill_lab() OR public.fn_can_order_clinical_tasks() THEN
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.server_updated_at ASC), '[]'::jsonb)
    INTO v_lab_orders
    FROM (
      SELECT *
      FROM public.lab_orders
      WHERE server_updated_at > v_cursor
        AND facility_id = v_fac_id
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) l;
  END IF;

  -- Facility-scoped Pharmacy Queue: Pharmacy staff ONLY (never Nurses/CHEWs/OIC or Lab staff)
  IF public.fn_can_fulfill_pharmacy() THEN
    SELECT coalesce(jsonb_agg(to_jsonb(ph) ORDER BY ph.server_updated_at ASC), '[]'::jsonb)
    INTO v_pharmacy_orders
    FROM (
      SELECT *
      FROM public.pharmacy_orders
      WHERE server_updated_at > v_cursor
        AND facility_id = v_fac_id
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) ph;
  END IF;

  IF v_is_clinical AND (public.fn_has_permission('referrals') OR public.fn_has_permission('clinical_encounters') OR public.fn_has_permission('patients')) THEN
    SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.server_updated_at ASC), '[]'::jsonb)
    INTO v_referrals
    FROM (
      SELECT *
      FROM public.referrals
      WHERE server_updated_at > v_cursor
        AND (from_facility_id = v_fac_id OR to_facility_id = v_fac_id)
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) r;
  END IF;

  -- Surveillance scoped by national/state/LGA/facility role
  IF v_role IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin', 'facility_admin')
     OR (v_is_clinical AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))) THEN
    SELECT coalesce(jsonb_agg(to_jsonb(sv) ORDER BY sv.server_updated_at ASC), '[]'::jsonb)
    INTO v_surveillance
    FROM (
      SELECT *
      FROM public.surveillance_notifications
      WHERE server_updated_at > v_cursor
        AND (
          v_role IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin')
          OR (v_role = 'state_admin' AND state_id = v_state_id)
          OR (v_role = 'lga_admin' AND lga_id = v_lga_id)
          OR (v_role IN ('facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst') AND facility_id = v_fac_id)
        )
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) sv;
  END IF;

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

REVOKE ALL ON FUNCTION public.pull_incremental_changes(timestamptz, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pull_incremental_changes(timestamptz, text, integer) TO authenticated;
