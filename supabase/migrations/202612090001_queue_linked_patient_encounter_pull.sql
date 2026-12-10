-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 008: Queue-Linked Patient &
-- Encounter Sync for Laboratory & Pharmacy Staff
-- ============================================================================
-- Fixes Lab & Pharmacy queue sync where `pull_incremental_changes` previously
-- returned `lab_orders` / `pharmacy_orders` without their linked `patients`
-- and `encounters` rows (causing local SQLite foreign-key skips/rollbacks and
-- preventing Lab/Pharmacy results from linking back to open encounters).
--
-- Security guarantees preserved:
--   - Lab staff (`lab` + perm_laboratory) receive ONLY patients and facility
--     encounters linked to `lab_orders` at their own facility (no NIN fields,
--     no pharmacy orders, no unrelated patients).
--   - Pharmacy staff (`pharm` + perm_pharmacy) receive ONLY patients and
--     facility encounters linked to `pharmacy_orders` at their own facility
--     (no NIN fields, no lab orders, no unrelated patients).
--   - Clinicians (`oc`, `nurse`, `asst`) keep longitudinal read + Lab queue
--     read-only access, with ZERO Pharmacy queue access.
-- ============================================================================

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
  v_can_fulfill_lab boolean := public.fn_can_fulfill_lab();
  v_can_fulfill_pharm boolean := public.fn_can_fulfill_pharmacy();
  v_can_order_tasks boolean := public.fn_can_order_clinical_tasks();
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

  -- 1. Facilities scoped by role/jurisdiction (clinical staff see all participating facilities)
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

  -- 2. Facility-scoped Laboratory Queue: Lab staff + clinicians (read-only), NEVER Pharmacy staff
  --    Include active Pending orders even if server_updated_at <= v_cursor so devices with
  --    an already-advanced cursor (e.g., installed PWA) always receive waiting lab orders.
  IF v_can_fulfill_lab OR v_can_order_tasks THEN
    SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.server_updated_at ASC), '[]'::jsonb)
    INTO v_lab_orders
    FROM (
      SELECT *
      FROM public.lab_orders
      WHERE facility_id = v_fac_id
        AND (server_updated_at > v_cursor OR status = 'Pending')
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) l;
  END IF;

  -- 3. Facility-scoped Pharmacy Queue: Pharmacy staff ONLY (never Nurses/CHEWs/OIC or Lab staff)
  IF v_can_fulfill_pharm THEN
    SELECT coalesce(jsonb_agg(to_jsonb(ph) ORDER BY ph.server_updated_at ASC), '[]'::jsonb)
    INTO v_pharmacy_orders
    FROM (
      SELECT *
      FROM public.pharmacy_orders
      WHERE facility_id = v_fac_id
        AND (server_updated_at > v_cursor OR status = 'Pending')
      ORDER BY server_updated_at ASC
      LIMIT v_limit
    ) ph;
  END IF;

  -- 4. Patients & Encounters
  IF v_can_read_longitudinal THEN
    -- Authorized longitudinal clinical staff (OIC / Nurse / Assistant)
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
  ELSIF v_can_fulfill_lab OR v_can_fulfill_pharm THEN
    -- Queue-scoped Lab / Pharmacy staff: include ONLY the patients and facility encounters
    -- tied to their returned queue orders (no NIN metadata, no cross-queue leakage),
    -- regardless of when the patient was originally registered.
    -- Note: public.patients.id is uuid, so jsonb patient_id text MUST be cast to uuid.
    SELECT coalesce(jsonb_agg(to_jsonb(p) ORDER BY p.server_updated_at ASC), '[]'::jsonb)
    INTO v_patients
    FROM (
      SELECT
        pt.*,
        NULL::text AS nin_masked,
        NULL::timestamptz AS nin_updated_at
      FROM public.patients pt
      WHERE pt.deleted_at IS NULL
        AND (
          (
            v_can_fulfill_lab
            AND pt.id IN (
              SELECT DISTINCT (x->>'patient_id')::uuid
              FROM jsonb_array_elements(v_lab_orders) x
              WHERE (x->>'patient_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            )
          )
          OR (
            v_can_fulfill_pharm
            AND pt.id IN (
              SELECT DISTINCT (x->>'patient_id')::uuid
              FROM jsonb_array_elements(v_pharmacy_orders) x
              WHERE (x->>'patient_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            )
          )
        )
      ORDER BY pt.server_updated_at ASC
      LIMIT v_limit
    ) p;

    SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.server_updated_at ASC), '[]'::jsonb)
    INTO v_encounters
    FROM (
      SELECT *
      FROM public.encounters enc
      WHERE enc.deleted_at IS NULL
        AND enc.facility_id = v_fac_id
        AND (
          (
            v_can_fulfill_lab
            AND (
              enc.id IN (
                SELECT DISTINCT (x->>'encounter_id')
                FROM jsonb_array_elements(v_lab_orders) x
                WHERE x->>'encounter_id' IS NOT NULL
              )
              OR (
                enc.server_updated_at > v_cursor
                AND EXISTS (
                  SELECT 1
                  FROM public.lab_orders lo
                  WHERE lo.encounter_id = enc.id
                    AND lo.facility_id = v_fac_id
                )
              )
            )
          )
          OR (
            v_can_fulfill_pharm
            AND (
              enc.id IN (
                SELECT DISTINCT (x->>'encounter_id')
                FROM jsonb_array_elements(v_pharmacy_orders) x
                WHERE x->>'encounter_id' IS NOT NULL
              )
              OR (
                enc.server_updated_at > v_cursor
                AND EXISTS (
                  SELECT 1
                  FROM public.pharmacy_orders po
                  WHERE po.encounter_id = enc.id
                    AND po.facility_id = v_fac_id
                )
              )
            )
          )
        )
      ORDER BY enc.server_updated_at ASC
      LIMIT v_limit
    ) e;
  END IF;

  -- 5. Referrals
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

  -- 6. Surveillance scoped by national/state/LGA/facility role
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

  -- 7. Advance cursor without letting out-of-band queue-linked patients/encounters
  --    jump past unpulled orders for Lab / Pharmacy staff.
  IF v_can_read_longitudinal THEN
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
  ELSE
    SELECT greatest(
      v_cursor,
      coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_facilities) x), v_cursor),
      coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_lab_orders) x), v_cursor),
      coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_pharmacy_orders) x), v_cursor),
      coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_referrals) x), v_cursor),
      coalesce((SELECT max((x->>'server_updated_at')::timestamptz) FROM jsonb_array_elements(v_surveillance) x), v_cursor)
    ) INTO v_next_cursor;
  END IF;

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
