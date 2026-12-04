-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 004: Staff Auth & RLS
-- Stage 4: Supabase Auth User Linking, Role-Based Least-Privilege RLS,
--          Cross-Facility Longitudinal Patient Access, and Hardened RPCs
-- ============================================================================
-- Security Guarantees:
--   1. Default-deny preserved: ZERO grants to PUBLIC or anon on any table,
--      sequence, or clinical RPC.
--   2. Server-side identity binding: all authorization derives from auth.uid()
--      resolved through public.user_accounts (never client metadata/headers).
--   3. Cross-facility longitudinal EHR: active clinical staff at active
--      participating facilities can search and read patient longitudinal records
--      across all participating facilities regardless of origin_facility_id and
--      independently of referrals.
--   4. Administrative isolation: national/state/LGA/facility admins are scoped
--      to their assigned jurisdiction and do NOT receive unrestricted clinical
--      chart or raw NIN access.
--   5. Sensitive NIN isolation: nin_ciphertext and nin_blind_hash are excluded
--      from direct client SELECT grants and accessed only via audited RPCs.
-- ============================================================================

-- 1. Staff Auth Identity Support Columns
-- ----------------------------------------------------------------------------
-- Allows staff without personal email addresses to authenticate via canonical
-- internal login emails (e.g. <staff_code_or_username>@staff.makset.ng) while
-- keeping contact_email optional for communications.

ALTER TABLE public.user_accounts
  ADD COLUMN IF NOT EXISTS auth_login_email text NULL,
  ADD COLUMN IF NOT EXISTS last_auth_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS invitation_status text NOT NULL DEFAULT 'not_sent',
  ADD COLUMN IF NOT EXISTS invited_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS onboarding_completed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS password_updated_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS must_change_password boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_user_accounts_invitation_status'
      AND conrelid = 'public.user_accounts'::regclass
  ) THEN
    ALTER TABLE public.user_accounts
      ADD CONSTRAINT chk_user_accounts_invitation_status
      CHECK (invitation_status IN ('not_sent', 'invited', 'accepted', 'completed'));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_accounts_auth_login_email
  ON public.user_accounts (lower(auth_login_email))
  WHERE auth_login_email IS NOT NULL AND deleted_at IS NULL;

-- Internal-only rate-limit ledger for pre-login onboarding lookups (zero client grants)
CREATE TABLE IF NOT EXISTS public.onboarding_verification_attempts (
  id bigserial PRIMARY KEY,
  attempt_bucket text NOT NULL,
  email_hash text NOT NULL,
  succeeded boolean NOT NULL DEFAULT false,
  attempted_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_onboarding_attempts_bucket_time
  ON public.onboarding_verification_attempts (attempt_bucket, attempted_at DESC);

CREATE INDEX IF NOT EXISTS idx_onboarding_attempts_email_time
  ON public.onboarding_verification_attempts (email_hash, attempted_at DESC);

ALTER TABLE public.onboarding_verification_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.onboarding_verification_attempts FROM PUBLIC, anon, authenticated;

-- 2. Authenticated Context Helpers (SECURITY DEFINER, RLS-bypass safe)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_current_user_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_current_role()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.role
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND u.status = 'Active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_is_active_user()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_accounts u
    LEFT JOIN public.facilities f
      ON f.id = u.assigned_facility_id
    WHERE u.auth_user_id = auth.uid()
      AND u.deleted_at IS NULL
      AND u.status = 'Active'
      AND (
        u.role IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin')
        OR (
          u.assigned_facility_id IS NOT NULL
          AND f.id IS NOT NULL
          AND f.deleted_at IS NULL
          AND f.status = 'Active'
        )
      )
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_current_state_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.assigned_state_id
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND u.status = 'Active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_current_lga_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.assigned_lga_id
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND u.status = 'Active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_current_facility_id()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.assigned_facility_id
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND u.status = 'Active'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.fn_is_active_clinical_staff()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.user_accounts u
    JOIN public.facilities f
      ON f.id = u.assigned_facility_id
    WHERE u.auth_user_id = auth.uid()
      AND u.deleted_at IS NULL
      AND u.status = 'Active'
      AND u.role IN ('oc', 'nurse', 'lab', 'pharm', 'asst')
      AND f.deleted_at IS NULL
      AND f.status = 'Active'
  );
$$;

CREATE OR REPLACE FUNCTION public.fn_has_permission(p_perm text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE((
    SELECT CASE p_perm
      WHEN 'patients' THEN u.perm_patients
      WHEN 'clinical_encounters' THEN u.perm_clinical_encounters
      WHEN 'laboratory' THEN u.perm_laboratory
      WHEN 'pharmacy' THEN u.perm_pharmacy
      WHEN 'referrals' THEN u.perm_referrals
      WHEN 'reports_dashboards' THEN u.perm_reports_dashboards
      WHEN 'manage_staff' THEN u.perm_manage_staff
      ELSE false
    END
    FROM public.user_accounts u
    WHERE u.auth_user_id = auth.uid()
      AND u.deleted_at IS NULL
      AND u.status = 'Active'
    LIMIT 1
  ), false);
$$;

-- Prevent non-supreme_admin updates from mutating auth_user_id, escalating role,
-- changing assigned jurisdiction/facility, or elevating their own account.
CREATE OR REPLACE FUNCTION public.fn_guard_user_account_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_role text;
  v_actor_id text;
BEGIN
  -- Allow server-side service role / SQL migrations / SECURITY DEFINER linkers
  IF auth.uid() IS NULL OR current_user NOT IN ('authenticated', 'anon') THEN
    RETURN NEW;
  END IF;

  SELECT u.id, u.role INTO v_actor_id, v_actor_role
  FROM public.user_accounts u
  WHERE u.auth_user_id = auth.uid()
    AND u.deleted_at IS NULL
    AND u.status = 'Active'
  LIMIT 1;

  IF v_actor_role = 'supreme_admin' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.id = v_actor_id THEN
      RAISE EXCEPTION 'Users cannot modify their own privileges or account status.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id THEN
      RAISE EXCEPTION 'auth_user_id cannot be reassigned by facility staff or local admins.'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM OLD.role
       OR NEW.assigned_state_id IS DISTINCT FROM OLD.assigned_state_id
       OR NEW.assigned_lga_id IS DISTINCT FROM OLD.assigned_lga_id
       OR NEW.assigned_facility_id IS DISTINCT FROM OLD.assigned_facility_id THEN
      RAISE EXCEPTION 'Only Supreme Admin may alter account role or geographic assignment.'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_user_account_mutation ON public.user_accounts;
CREATE TRIGGER trg_guard_user_account_mutation
  BEFORE UPDATE ON public.user_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_guard_user_account_mutation();

-- 3. Supabase Auth <-> user_accounts Linking & Session Profile RPC
-- ----------------------------------------------------------------------------
-- Called by the app immediately after Supabase Auth signInWithPassword().
-- Reads confirmed email directly from auth.users (never trusts client claims),
-- binds user_accounts.auth_user_id on first login when matched by confirmed
-- auth_login_email or contact_email, enforces active account/facility status,
-- and returns authoritative staff/admin profile + permissions.

CREATE OR REPLACE FUNCTION public.link_and_fetch_staff_profile()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auth_email text;
  v_email_confirmed_at timestamptz;
  v_acc public.user_accounts%ROWTYPE;
  v_fac public.facilities%ROWTYPE;
  v_linked_now boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'unauthenticated',
      'message', 'Valid Supabase authentication session is required.'
    );
  END IF;

  -- 1. Direct lookup by linked auth_user_id
  SELECT * INTO v_acc
  FROM public.user_accounts u
  WHERE u.auth_user_id = v_uid
    AND u.deleted_at IS NULL
  LIMIT 1;

  -- 2. First-time claim by verified auth.users email -> auth_login_email or contact_email
  IF NOT FOUND THEN
    SELECT lower(btrim(au.email)), au.email_confirmed_at
      INTO v_auth_email, v_email_confirmed_at
    FROM auth.users au
    WHERE au.id = v_uid
    LIMIT 1;

    IF v_auth_email IS NULL OR v_email_confirmed_at IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'email_unverified',
        'message', 'Authenticated account email is not confirmed for MaKSET linking.'
      );
    END IF;

    SELECT * INTO v_acc
    FROM public.user_accounts u
    WHERE u.deleted_at IS NULL
      AND u.auth_user_id IS NULL
      AND (
        (u.auth_login_email IS NOT NULL AND lower(btrim(u.auth_login_email)) = v_auth_email)
        OR (u.contact_email IS NOT NULL AND lower(btrim(u.contact_email)) = v_auth_email)
      )
    ORDER BY
      CASE WHEN u.auth_login_email IS NOT NULL AND lower(btrim(u.auth_login_email)) = v_auth_email THEN 0 ELSE 1 END,
      u.created_at ASC
    LIMIT 1
    FOR UPDATE;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'not_provisioned',
        'message', 'No registered MaKSET staff or administrative profile matches this login.'
      );
    END IF;

    IF v_acc.status <> 'Active' THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'account_inactive',
        'status', v_acc.status,
        'message', format('Your account is currently %s. Contact your administrator.', v_acc.status)
      );
    END IF;

    UPDATE public.user_accounts
       SET auth_user_id = v_uid,
           auth_login_email = COALESCE(auth_login_email, v_auth_email),
           invitation_status = CASE
             WHEN invitation_status IN ('not_sent', 'invited') THEN 'accepted'
             ELSE invitation_status
           END,
           last_auth_at = now()
     WHERE id = v_acc.id
       AND auth_user_id IS NULL
    RETURNING * INTO v_acc;

    v_linked_now := true;

    INSERT INTO public.audit_logs (
      id,
      actor_id,
      actor_name,
      facility_id,
      action_type,
      entity_table,
      entity_id,
      summary,
      metadata_json
    )
    VALUES (
      gen_random_uuid()::text,
      v_acc.id,
      v_acc.full_name,
      v_acc.assigned_facility_id,
      'LINK_SUPABASE_AUTH_USER',
      'user_accounts',
      v_acc.id,
      format('Linked Supabase Auth session for %s (%s)', v_acc.full_name, v_acc.role),
      jsonb_build_object('auth_user_id', v_uid, 'role', v_acc.role)
    );
  END IF;

  IF v_acc.status <> 'Active' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'account_inactive',
      'status', v_acc.status,
      'message', format('Your account is currently %s. Contact your administrator.', v_acc.status)
    );
  END IF;

  IF v_acc.assigned_facility_id IS NOT NULL THEN
    SELECT * INTO v_fac
    FROM public.facilities f
    WHERE f.id = v_acc.assigned_facility_id
      AND f.deleted_at IS NULL
    LIMIT 1;

    IF v_acc.role IN ('oc', 'nurse', 'lab', 'pharm', 'asst', 'facility_admin') THEN
      IF NOT FOUND OR v_fac.status <> 'Active' THEN
        RETURN jsonb_build_object(
          'ok', false,
          'reason', 'facility_inactive',
          'message', 'Your assigned healthcare facility is not active on MaKSET.'
        );
      END IF;
    END IF;
  END IF;

  IF NOT v_linked_now THEN
    UPDATE public.user_accounts
       SET invitation_status = CASE
             WHEN invitation_status = 'invited' THEN 'accepted'
             ELSE invitation_status
           END,
           last_auth_at = now()
     WHERE id = v_acc.id
    RETURNING * INTO v_acc;
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'linkedNow', v_linked_now,
    'account', jsonb_build_object(
      'id', v_acc.id,
      'authUserId', v_acc.auth_user_id,
      'staffCode', v_acc.staff_code,
      'username', v_acc.username,
      'fullName', v_acc.full_name,
      'contactEmail', v_acc.contact_email,
      'authLoginEmail', v_acc.auth_login_email,
      'role', v_acc.role,
      'status', v_acc.status,
      'assignedStateId', v_acc.assigned_state_id,
      'assignedLgaId', v_acc.assigned_lga_id,
      'assignedFacilityId', v_acc.assigned_facility_id,
      'facilityName', COALESCE(v_fac.name, v_acc.facility_name, ''),
      'invitationStatus', v_acc.invitation_status,
      'invitedAt', v_acc.invited_at,
      'onboardingCompletedAt', v_acc.onboarding_completed_at,
      'passwordUpdatedAt', v_acc.password_updated_at,
      'mustChangePassword', v_acc.must_change_password,
      'permissions', jsonb_build_object(
        'patients', v_acc.perm_patients,
        'clinicalEncounters', v_acc.perm_clinical_encounters,
        'laboratory', v_acc.perm_laboratory,
        'pharmacy', v_acc.perm_pharmacy,
        'referrals', v_acc.perm_referrals,
        'reportsDashboards', v_acc.perm_reports_dashboards,
        'manageStaff', v_acc.perm_manage_staff
      )
    )
  );
END;
$$;

-- 3b. Secure First-Time Facility Verification RPC (Unconfigured Devices & Invite Links)
-- ----------------------------------------------------------------------------
-- Verifies an exact (email, full_name) match against an active pre-provisioned
-- facility staff account and its active assigned facility. Enforces server-side
-- rate limiting, session/invite lock when auth.uid() is present, generic failure
-- responses to prevent account enumeration, and returns ONLY minimal facility
-- metadata (no staff directory, no permissions, no passwords, no clinical data).

CREATE OR REPLACE FUNCTION public.verify_staff_onboarding_facility(
  p_email text,
  p_full_name text,
  p_device_fingerprint text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auth_email text;
  v_auth_confirmed timestamptz;
  v_clean_email text := lower(btrim(coalesce(p_email, '')));
  v_clean_name text := lower(regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g'));
  v_email_hash text;
  v_bucket text;
  v_bucket_failures integer := 0;
  v_email_failures integer := 0;
  v_acc public.user_accounts%ROWTYPE;
  v_fac public.facilities%ROWTYPE;
  v_generic_error constant text :=
    'Unable to verify a matching active staff registration. Check your registered email address and full name, or contact your Officer-in-Charge / Administrator.';
BEGIN
  v_email_hash := encode(sha256(convert_to(v_clean_email, 'UTF8')), 'hex');
  v_bucket := encode(
    sha256(
      convert_to(
        coalesce(v_uid::text, 'anon') || '|' ||
        coalesce(nullif(btrim(coalesce(p_device_fingerprint, '')), ''), host(inet_client_addr()), 'unknown'),
        'UTF8'
      )
    ),
    'hex'
  );

  DELETE FROM public.onboarding_verification_attempts
  WHERE attempted_at < now() - interval '24 hours';

  SELECT count(*) INTO v_bucket_failures
  FROM public.onboarding_verification_attempts a
  WHERE a.attempt_bucket = v_bucket
    AND a.succeeded = false
    AND a.attempted_at >= now() - interval '15 minutes';

  SELECT count(*) INTO v_email_failures
  FROM public.onboarding_verification_attempts a
  WHERE a.email_hash = v_email_hash
    AND a.succeeded = false
    AND a.attempted_at >= now() - interval '15 minutes';

  IF v_bucket_failures >= 5 OR v_email_failures >= 5 THEN
    RETURN jsonb_build_object(
      'ok', false,
      'error', v_generic_error
    );
  END IF;

  IF v_clean_email = '' OR v_clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' OR length(v_clean_name) < 2 THEN
    INSERT INTO public.onboarding_verification_attempts (attempt_bucket, email_hash, succeeded)
    VALUES (v_bucket, v_email_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'error', v_generic_error
    );
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT lower(btrim(au.email)), au.email_confirmed_at
      INTO v_auth_email, v_auth_confirmed
    FROM auth.users au
    WHERE au.id = v_uid
    LIMIT 1;

    IF v_auth_email IS NULL OR v_auth_confirmed IS NULL OR v_auth_email <> v_clean_email THEN
      INSERT INTO public.onboarding_verification_attempts (attempt_bucket, email_hash, succeeded)
      VALUES (v_bucket, v_email_hash, false);
      RETURN jsonb_build_object(
        'ok', false,
        'error', v_generic_error
      );
    END IF;
  END IF;

  SELECT u.* INTO v_acc
  FROM public.user_accounts u
  JOIN public.facilities f
    ON f.id = u.assigned_facility_id
  WHERE u.deleted_at IS NULL
    AND u.status = 'Active'
    AND u.role IN ('oc', 'nurse', 'lab', 'pharm', 'asst')
    AND f.deleted_at IS NULL
    AND f.status = 'Active'
    AND (
      (u.contact_email IS NOT NULL AND lower(btrim(u.contact_email)) = v_clean_email)
      OR (u.auth_login_email IS NOT NULL AND lower(btrim(u.auth_login_email)) = v_clean_email)
    )
    AND lower(regexp_replace(btrim(u.full_name), '\s+', ' ', 'g')) = v_clean_name
    AND (
      v_uid IS NULL
      OR u.auth_user_id = v_uid
      OR (
        u.auth_user_id IS NULL
        AND NOT EXISTS (
          SELECT 1
          FROM public.user_accounts existing_u
          WHERE existing_u.auth_user_id = v_uid
            AND existing_u.deleted_at IS NULL
        )
      )
    )
  ORDER BY u.created_at ASC
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.onboarding_verification_attempts (attempt_bucket, email_hash, succeeded)
    VALUES (v_bucket, v_email_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'error', v_generic_error
    );
  END IF;

  SELECT * INTO v_fac
  FROM public.facilities f
  WHERE f.id = v_acc.assigned_facility_id
    AND f.deleted_at IS NULL
    AND f.status = 'Active'
  LIMIT 1;

  IF NOT FOUND THEN
    INSERT INTO public.onboarding_verification_attempts (attempt_bucket, email_hash, succeeded)
    VALUES (v_bucket, v_email_hash, false);
    RETURN jsonb_build_object(
      'ok', false,
      'error', v_generic_error
    );
  END IF;

  INSERT INTO public.onboarding_verification_attempts (attempt_bucket, email_hash, succeeded)
  VALUES (v_bucket, v_email_hash, true);

  RETURN jsonb_build_object(
    'ok', true,
    'facility', jsonb_build_object(
      'id', v_fac.id,
      'code', v_fac.code,
      'name', v_fac.name,
      'type', v_fac.type,
      'lgaId', v_fac.lga_id,
      'lga', v_fac.lga_name,
      'stateId', v_fac.state_id,
      'stateName', v_fac.state_name,
      'ward', v_fac.ward,
      'address', v_fac.address
    ),
    'onboarding', jsonb_build_object(
      'invitationStatus', v_acc.invitation_status,
      'mustChangePassword', v_acc.must_change_password,
      'hasCompletedSetup', (v_acc.onboarding_completed_at IS NOT NULL)
    )
  );
END;
$$;

-- 3c. Authenticated Staff Onboarding Completion RPC
-- ----------------------------------------------------------------------------
-- Validates username/staff code against the authenticated session's own
-- user_accounts row, records onboarding completion & password update status,
-- and returns the authoritative account payload.

CREATE OR REPLACE FUNCTION public.complete_staff_onboarding(
  p_username_or_code text,
  p_password_updated boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_auth_email text;
  v_email_confirmed_at timestamptz;
  v_ident text := lower(btrim(coalesce(p_username_or_code, '')));
  v_acc public.user_accounts%ROWTYPE;
  v_fac public.facilities%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'unauthenticated',
      'message', 'Valid Supabase authentication session is required.'
    );
  END IF;

  IF v_ident = '' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'invalid_identifier',
      'message', 'Enter your assigned username or staff ID.'
    );
  END IF;

  SELECT * INTO v_acc
  FROM public.user_accounts u
  WHERE u.auth_user_id = v_uid
    AND u.deleted_at IS NULL
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT lower(btrim(au.email)), au.email_confirmed_at
      INTO v_auth_email, v_email_confirmed_at
    FROM auth.users au
    WHERE au.id = v_uid
    LIMIT 1;

    IF v_auth_email IS NULL OR v_email_confirmed_at IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'email_unverified',
        'message', 'Authenticated account email is not confirmed.'
      );
    END IF;

    SELECT * INTO v_acc
    FROM public.user_accounts u
    WHERE u.deleted_at IS NULL
      AND u.auth_user_id IS NULL
      AND (
        (u.auth_login_email IS NOT NULL AND lower(btrim(u.auth_login_email)) = v_auth_email)
        OR (u.contact_email IS NOT NULL AND lower(btrim(u.contact_email)) = v_auth_email)
      )
    ORDER BY u.created_at ASC
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'not_provisioned',
      'message', 'No pre-provisioned MaKSET account matches this invitation.'
    );
  END IF;

  IF v_acc.status <> 'Active' THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'account_inactive',
      'message', format('Your account is currently %s. Contact your administrator.', v_acc.status)
    );
  END IF;

  IF v_ident <> lower(btrim(v_acc.username))
     AND v_ident <> lower(btrim(v_acc.staff_code))
     AND v_ident <> lower(btrim(v_acc.id)) THEN
    RETURN jsonb_build_object(
      'ok', false,
      'reason', 'identifier_mismatch',
      'message', 'The username or staff ID does not match this invited MaKSET account.'
    );
  END IF;

  IF v_acc.role IN ('oc', 'nurse', 'lab', 'pharm', 'asst', 'facility_admin') THEN
    IF v_acc.assigned_facility_id IS NULL THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'facility_inactive',
        'message', 'Your account is not assigned to an active healthcare facility on MaKSET.'
      );
    END IF;
    SELECT * INTO v_fac
    FROM public.facilities f
    WHERE f.id = v_acc.assigned_facility_id
      AND f.deleted_at IS NULL
      AND f.status = 'Active'
    LIMIT 1;

    IF NOT FOUND THEN
      RETURN jsonb_build_object(
        'ok', false,
        'reason', 'facility_inactive',
        'message', 'Your assigned healthcare facility is not active on MaKSET.'
      );
    END IF;
  ELSIF v_acc.assigned_facility_id IS NOT NULL THEN
    SELECT * INTO v_fac
    FROM public.facilities f
    WHERE f.id = v_acc.assigned_facility_id
      AND f.deleted_at IS NULL
    LIMIT 1;
  END IF;

  UPDATE public.user_accounts
     SET auth_user_id = COALESCE(auth_user_id, v_uid),
         invitation_status = 'completed',
         onboarding_completed_at = COALESCE(onboarding_completed_at, now()),
         password_updated_at = CASE WHEN p_password_updated THEN now() ELSE password_updated_at END,
         must_change_password = CASE WHEN p_password_updated THEN false ELSE must_change_password END,
         last_auth_at = now()
   WHERE id = v_acc.id
  RETURNING * INTO v_acc;

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_name,
    facility_id,
    action_type,
    entity_table,
    entity_id,
    summary,
    metadata_json
  )
  VALUES (
    gen_random_uuid()::text,
    v_acc.id,
    v_acc.full_name,
    v_acc.assigned_facility_id,
    'COMPLETE_STAFF_ONBOARDING',
    'user_accounts',
    v_acc.id,
    format('%s completed MaKSET account onboarding (%s)', v_acc.full_name, v_acc.role),
    jsonb_build_object(
      'password_updated', p_password_updated,
      'invitation_status', v_acc.invitation_status
    )
  );

  RETURN jsonb_build_object(
    'ok', true,
    'account', jsonb_build_object(
      'id', v_acc.id,
      'authUserId', v_acc.auth_user_id,
      'staffCode', v_acc.staff_code,
      'username', v_acc.username,
      'fullName', v_acc.full_name,
      'contactEmail', v_acc.contact_email,
      'authLoginEmail', v_acc.auth_login_email,
      'role', v_acc.role,
      'status', v_acc.status,
      'assignedStateId', v_acc.assigned_state_id,
      'assignedLgaId', v_acc.assigned_lga_id,
      'assignedFacilityId', v_acc.assigned_facility_id,
      'facilityName', COALESCE(v_fac.name, v_acc.facility_name, ''),
      'invitationStatus', v_acc.invitation_status,
      'invitedAt', v_acc.invited_at,
      'onboardingCompletedAt', v_acc.onboarding_completed_at,
      'passwordUpdatedAt', v_acc.password_updated_at,
      'mustChangePassword', v_acc.must_change_password,
      'permissions', jsonb_build_object(
        'patients', v_acc.perm_patients,
        'clinicalEncounters', v_acc.perm_clinical_encounters,
        'laboratory', v_acc.perm_laboratory,
        'pharmacy', v_acc.perm_pharmacy,
        'referrals', v_acc.perm_referrals,
        'reportsDashboards', v_acc.perm_reports_dashboards,
        'manageStaff', v_acc.perm_manage_staff
      )
    )
  );
END;
$$;

-- 4. Protected NIN Isolation RPCs (No direct raw NIN reads)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.check_nin_blind_hash_conflict(
  p_patient_id uuid,
  p_nin_blind_hash text
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_hash text := btrim(coalesce(p_nin_blind_hash, ''));
BEGIN
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('patients')) THEN
    RAISE EXCEPTION 'Unauthorized NIN duplicate verification.'
      USING ERRCODE = '42501';
  END IF;

  IF v_hash = '' THEN
    RETURN false;
  END IF;

  RETURN EXISTS (
    SELECT 1
    FROM public.patient_sensitive_identifiers s
    JOIN public.patients p
      ON p.id = s.patient_id
    WHERE s.nin_blind_hash = v_hash
      AND p.deleted_at IS NULL
      AND (p_patient_id IS NULL OR s.patient_id <> p_patient_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.upsert_patient_sensitive_nin(
  p_patient_id uuid,
  p_nin_masked text,
  p_nin_ciphertext text,
  p_nin_blind_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_actor_id text := public.fn_current_user_id();
  v_facility_id text := public.fn_current_facility_id();
  v_actor_name text;
  v_conflict boolean := false;
BEGIN
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('patients')) THEN
    RAISE EXCEPTION 'Unauthorized patient NIN modification.'
      USING ERRCODE = '42501';
  END IF;

  IF p_patient_id IS NULL THEN
    RAISE EXCEPTION 'p_patient_id is required.' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.patients p WHERE p.id = p_patient_id AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Patient % not found.', p_patient_id USING ERRCODE = 'P0002';
  END IF;

  v_conflict := public.check_nin_blind_hash_conflict(p_patient_id, p_nin_blind_hash);
  IF v_conflict THEN
    RAISE EXCEPTION 'This NIN is already associated with another MaKSET patient.'
      USING ERRCODE = '23505';
  END IF;

  SELECT u.full_name INTO v_actor_name
  FROM public.user_accounts u
  WHERE u.id = v_actor_id;

  INSERT INTO public.patient_sensitive_identifiers (
    patient_id,
    nin_masked,
    nin_ciphertext,
    nin_blind_hash,
    nin_updated_at,
    nin_updated_by_id,
    nin_updated_by_name,
    updated_at
  )
  VALUES (
    p_patient_id,
    p_nin_masked,
    p_nin_ciphertext,
    nullif(btrim(coalesce(p_nin_blind_hash, '')), ''),
    now(),
    v_actor_id,
    coalesce(v_actor_name, 'Authenticated Staff'),
    now()
  )
  ON CONFLICT (patient_id) DO UPDATE SET
    nin_masked = excluded.nin_masked,
    nin_ciphertext = excluded.nin_ciphertext,
    nin_blind_hash = excluded.nin_blind_hash,
    nin_updated_at = now(),
    nin_updated_by_id = v_actor_id,
    nin_updated_by_name = coalesce(v_actor_name, 'Authenticated Staff'),
    updated_at = now();

  INSERT INTO public.audit_logs (
    id,
    actor_id,
    actor_name,
    facility_id,
    action_type,
    entity_table,
    entity_id,
    summary
  )
  VALUES (
    gen_random_uuid()::text,
    v_actor_id,
    coalesce(v_actor_name, 'Authenticated Staff'),
    v_facility_id,
    'UPSERT_PATIENT_NIN',
    'patient_sensitive_identifiers',
    p_patient_id::text,
    format('%s updated protected NIN (%s) for patient %s', coalesce(v_actor_name, v_actor_id), coalesce(p_nin_masked, 'masked'), p_patient_id)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'patientId', p_patient_id,
    'ninMasked', p_nin_masked
  );
END;
$$;

-- 5. Harden Stage 3 SECURITY DEFINER RPCs with Explicit Role & Scope Checks
-- ----------------------------------------------------------------------------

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
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('patients')) THEN
    RAISE EXCEPTION 'Unauthorized patient identity reconciliation.'
      USING ERRCODE = '42501';
  END IF;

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

  IF v_existing.short_id_status = 'confirmed' THEN
    RETURN QUERY SELECT
      v_existing.id,
      v_clean_provisional,
      v_existing.short_id,
      (v_existing.short_id <> v_clean_provisional);
    RETURN;
  END IF;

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
  -- Cross-facility longitudinal patient search is permitted to active clinical staff
  -- across ALL participating MaKSET facilities regardless of origin_facility_id.
  IF NOT (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
    )
  ) THEN
    RAISE EXCEPTION 'Unauthorized longitudinal patient search.'
      USING ERRCODE = '42501';
  END IF;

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
  v_facility_id text := public.fn_current_facility_id();
  v_patient jsonb;
  v_encounters jsonb;
  v_amendments jsonb;
  v_immunizations jsonb;
  v_referrals jsonb;
BEGIN
  IF NOT (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
    )
  ) THEN
    RAISE EXCEPTION 'Unauthorized longitudinal patient record access.'
      USING ERRCODE = '42501';
  END IF;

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

  -- Full longitudinal encounters across ALL participating facilities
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

  -- Referrals shown only where the clinician's facility is sender or recipient
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_referrals
  FROM public.referrals r
  WHERE r.patient_id = p_patient_id
    AND (r.from_facility_id = v_facility_id OR r.to_facility_id = v_facility_id);

  RETURN jsonb_build_object(
    'patient', v_patient,
    'encounters', v_encounters,
    'amendments', v_amendments,
    'immunizations', v_immunizations,
    'referrals', v_referrals
  );
END;
$$;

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
  v_actor_id text := public.fn_current_user_id();
  v_actor_facility text := public.fn_current_facility_id();
  v_actor_name text;
BEGIN
  IF NOT (public.fn_is_active_clinical_staff() AND public.fn_has_permission('clinical_encounters')) THEN
    RAISE EXCEPTION 'Unauthorized clinical encounter amendment.'
      USING ERRCODE = '42501';
  END IF;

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

  SELECT u.full_name INTO v_actor_name
  FROM public.user_accounts u
  WHERE u.id = v_actor_id;

  -- Authoritative actor & facility derived from verified session (never spoofed by caller params)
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
    v_actor_facility,
    v_actor_id,
    coalesce(v_actor_name, p_amended_by_name),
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
    v_actor_id,
    coalesce(v_actor_name, p_amended_by_name),
    v_actor_facility,
    'AMEND_CLINICAL_ENCOUNTER',
    'encounters',
    p_encounter_id,
    format('%s amended %s on encounter %s: %s', coalesce(v_actor_name, p_amended_by_name), p_field_name, p_encounter_id, v_reason),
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
  IF NOT public.fn_is_active_user() THEN
    RAISE EXCEPTION 'Unauthorized sync operation.'
      USING ERRCODE = '42501';
  END IF;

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

  -- Facility-scoped lab, pharmacy & referrals strictly pinned to caller's assigned facility
  IF v_is_clinical AND (public.fn_has_permission('laboratory') OR public.fn_has_permission('clinical_encounters')) THEN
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

  IF v_is_clinical AND (public.fn_has_permission('pharmacy') OR public.fn_has_permission('clinical_encounters')) THEN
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

-- 6. Least-Privilege Privilege Grants (authenticated ONLY, never anon/PUBLIC)
-- ----------------------------------------------------------------------------

GRANT USAGE ON SCHEMA public TO authenticated;

-- Reference & Admin Geography
GRANT SELECT, INSERT, UPDATE ON TABLE public.states TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.lgas TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.facilities TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.device_registrations TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.system_settings TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.user_accounts TO authenticated;

-- Longitudinal Patient Identity & Protected NIN Column Isolation
GRANT SELECT, INSERT, UPDATE ON TABLE public.patients TO authenticated;
GRANT SELECT (
  patient_id,
  nin_masked,
  nin_updated_at,
  nin_updated_by_id,
  nin_updated_by_name,
  updated_at,
  server_updated_at,
  sync_version
) ON TABLE public.patient_sensitive_identifiers TO authenticated;
GRANT INSERT, UPDATE ON TABLE public.patient_sensitive_identifiers TO authenticated;
GRANT SELECT ON TABLE public.patient_id_reconciliations TO authenticated;
GRANT SELECT, INSERT ON TABLE public.patient_verification_events TO authenticated;

-- Encounters & Append-Only Amendments
GRANT SELECT, INSERT, UPDATE ON TABLE public.encounters TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.encounter_immunizations TO authenticated;
GRANT SELECT, INSERT ON TABLE public.encounter_amendments TO authenticated;

-- Facility-Scoped Queues
GRANT SELECT, INSERT, UPDATE ON TABLE public.lab_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.lab_order_items TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.pharmacy_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.encounter_medication_orders TO authenticated;

-- Referrals
GRANT SELECT, INSERT, UPDATE ON TABLE public.referrals TO authenticated;
GRANT SELECT, INSERT ON TABLE public.referral_clinical_snapshots TO authenticated;

-- Surveillance, Metrics & Notifications
GRANT SELECT, INSERT, UPDATE ON TABLE public.surveillance_notifications TO authenticated;
GRANT SELECT, INSERT ON TABLE public.surveillance_case_history TO authenticated;
GRANT SELECT, INSERT ON TABLE public.case_notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.facility_health_metrics TO authenticated;
GRANT SELECT, INSERT, UPDATE ON TABLE public.notifications TO authenticated;

-- Share Logs, Audit Logs & Idempotency
GRANT SELECT, INSERT ON TABLE public.share_logs TO authenticated;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO authenticated;
GRANT SELECT ON TABLE public.sync_idempotency_log TO authenticated;

-- RPC Execute Grants (authenticated ONLY)
GRANT EXECUTE ON FUNCTION public.fn_current_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_current_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_is_active_user() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_current_state_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_current_lga_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_current_facility_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_is_active_clinical_staff() TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_has_permission(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.link_and_fetch_staff_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_staff_onboarding(text, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.verify_staff_onboarding_facility(text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_nin_blind_hash_conflict(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_patient_sensitive_nin(uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_patient_identity(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.search_longitudinal_patients(text, integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_patient_longitudinal_record(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.amend_completed_encounter(text, text, text, text, text, jsonb, jsonb, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_sync_idempotency(text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.pull_incremental_changes(timestamptz, text, integer) TO authenticated;

-- Ensure internal-only functions stay revoked from all client roles
REVOKE ALL ON FUNCTION public.allocate_confirmed_short_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_guard_user_account_mutation() FROM PUBLIC, anon, authenticated;

-- 7. Row Level Security Policies Across All 27 Tables
-- ----------------------------------------------------------------------------

-- [1] states
DROP POLICY IF EXISTS states_select_active_user ON public.states;
CREATE POLICY states_select_active_user
  ON public.states FOR SELECT TO authenticated
  USING (public.fn_is_active_user());

DROP POLICY IF EXISTS states_write_supreme ON public.states;
CREATE POLICY states_write_supreme
  ON public.states FOR ALL TO authenticated
  USING (public.fn_current_role() = 'supreme_admin')
  WITH CHECK (public.fn_current_role() = 'supreme_admin');

-- [2] lgas
DROP POLICY IF EXISTS lgas_select_active_user ON public.lgas;
CREATE POLICY lgas_select_active_user
  ON public.lgas FOR SELECT TO authenticated
  USING (public.fn_is_active_user());

DROP POLICY IF EXISTS lgas_write_supreme ON public.lgas;
CREATE POLICY lgas_write_supreme
  ON public.lgas FOR ALL TO authenticated
  USING (public.fn_current_role() = 'supreme_admin')
  WITH CHECK (public.fn_current_role() = 'supreme_admin');

-- [3] facilities
DROP POLICY IF EXISTS facilities_select_scoped ON public.facilities;
CREATE POLICY facilities_select_scoped
  ON public.facilities FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      public.fn_is_active_clinical_staff()
      OR public.fn_current_role() IN ('supreme_admin', 'fmoh_admin', 'ncdc_admin')
      OR (public.fn_current_role() = 'state_admin' AND state_id = public.fn_current_state_id())
      OR (public.fn_current_role() = 'lga_admin' AND lga_id = public.fn_current_lga_id())
      OR (public.fn_current_role() = 'facility_admin' AND id = public.fn_current_facility_id())
    )
  );

DROP POLICY IF EXISTS facilities_insert_supreme ON public.facilities;
CREATE POLICY facilities_insert_supreme
  ON public.facilities FOR INSERT TO authenticated
  WITH CHECK (public.fn_current_role() = 'supreme_admin');

DROP POLICY IF EXISTS facilities_update_supreme ON public.facilities;
CREATE POLICY facilities_update_supreme
  ON public.facilities FOR UPDATE TO authenticated
  USING (public.fn_current_role() = 'supreme_admin')
  WITH CHECK (public.fn_current_role() = 'supreme_admin');

-- [4] device_registrations (active facility staff may read/register devices for their assigned facility ONLY)
DROP POLICY IF EXISTS device_registrations_select_scoped ON public.device_registrations;
CREATE POLICY device_registrations_select_scoped
  ON public.device_registrations FOR SELECT TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR public.fn_is_active_clinical_staff()
      )
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS device_registrations_write_scoped ON public.device_registrations;
DROP POLICY IF EXISTS device_registrations_insert_scoped ON public.device_registrations;
CREATE POLICY device_registrations_insert_scoped
  ON public.device_registrations FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR public.fn_is_active_clinical_staff()
      )
      AND facility_id = public.fn_current_facility_id()
      AND (onboarded_by_user_id IS NULL OR onboarded_by_user_id = public.fn_current_user_id())
    )
  );

DROP POLICY IF EXISTS device_registrations_update_scoped ON public.device_registrations;
CREATE POLICY device_registrations_update_scoped
  ON public.device_registrations FOR UPDATE TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR public.fn_is_active_clinical_staff()
      )
      AND facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR public.fn_is_active_clinical_staff()
      )
      AND facility_id = public.fn_current_facility_id()
      AND (onboarded_by_user_id IS NULL OR onboarded_by_user_id = public.fn_current_user_id())
    )
  );

-- [5] system_settings
DROP POLICY IF EXISTS system_settings_select_active ON public.system_settings;
CREATE POLICY system_settings_select_active
  ON public.system_settings FOR SELECT TO authenticated
  USING (public.fn_is_active_user());

DROP POLICY IF EXISTS system_settings_write_supreme ON public.system_settings;
CREATE POLICY system_settings_write_supreme
  ON public.system_settings FOR ALL TO authenticated
  USING (public.fn_current_role() = 'supreme_admin')
  WITH CHECK (public.fn_current_role() = 'supreme_admin');

-- [6] user_accounts
DROP POLICY IF EXISTS user_accounts_select_scoped ON public.user_accounts;
CREATE POLICY user_accounts_select_scoped
  ON public.user_accounts FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND (
      auth_user_id = auth.uid()
      OR public.fn_current_role() = 'supreme_admin'
      OR (
        public.fn_current_role() = 'state_admin'
        AND assigned_state_id = public.fn_current_state_id()
        AND role IN ('lga_admin', 'facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst')
      )
      OR (
        public.fn_current_role() = 'lga_admin'
        AND assigned_lga_id = public.fn_current_lga_id()
        AND role IN ('facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst')
      )
      OR (
        (
          public.fn_current_role() = 'facility_admin'
          OR (
            public.fn_is_active_clinical_staff()
            AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('manage_staff'))
          )
        )
        AND assigned_facility_id = public.fn_current_facility_id()
        AND role IN ('facility_admin', 'oc', 'nurse', 'lab', 'pharm', 'asst')
      )
    )
  );

DROP POLICY IF EXISTS user_accounts_insert_scoped ON public.user_accounts;
CREATE POLICY user_accounts_insert_scoped
  ON public.user_accounts FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (
          public.fn_is_active_clinical_staff()
          AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('manage_staff'))
        )
      )
      AND role IN ('nurse', 'lab', 'pharm', 'asst')
      AND assigned_facility_id = public.fn_current_facility_id()
      AND auth_user_id IS NULL
    )
  );

DROP POLICY IF EXISTS user_accounts_update_scoped ON public.user_accounts;
CREATE POLICY user_accounts_update_scoped
  ON public.user_accounts FOR UPDATE TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (
          public.fn_is_active_clinical_staff()
          AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('manage_staff'))
        )
      )
      AND id <> public.fn_current_user_id()
      AND role IN ('nurse', 'lab', 'pharm', 'asst')
      AND assigned_facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_current_role() = 'supreme_admin'
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (
          public.fn_is_active_clinical_staff()
          AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('manage_staff'))
        )
      )
      AND id <> public.fn_current_user_id()
      AND role IN ('nurse', 'lab', 'pharm', 'asst')
      AND assigned_facility_id = public.fn_current_facility_id()
    )
  );

-- [7] patients (Cross-Facility Longitudinal EHR — NEVER restricted by origin_facility_id or referrals)
DROP POLICY IF EXISTS patients_select_longitudinal ON public.patients;
CREATE POLICY patients_select_longitudinal
  ON public.patients FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
      OR (
        public.fn_has_permission('laboratory')
        AND EXISTS (
          SELECT 1
          FROM public.lab_orders lo
          WHERE lo.patient_id = patients.id
            AND lo.facility_id = public.fn_current_facility_id()
        )
      )
      OR (
        public.fn_has_permission('pharmacy')
        AND EXISTS (
          SELECT 1
          FROM public.pharmacy_orders po
          WHERE po.patient_id = patients.id
            AND po.facility_id = public.fn_current_facility_id()
        )
      )
    )
  );

DROP POLICY IF EXISTS patients_insert_clinical ON public.patients;
CREATE POLICY patients_insert_clinical
  ON public.patients FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
    AND (origin_facility_id IS NULL OR origin_facility_id = public.fn_current_facility_id())
  );

DROP POLICY IF EXISTS patients_update_clinical ON public.patients;
CREATE POLICY patients_update_clinical
  ON public.patients FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  );

-- [8] patient_sensitive_identifiers (nin_ciphertext & nin_blind_hash blocked from SELECT)
DROP POLICY IF EXISTS patient_sensitive_select_clinical ON public.patient_sensitive_identifiers;
CREATE POLICY patient_sensitive_select_clinical
  ON public.patient_sensitive_identifiers FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  );

DROP POLICY IF EXISTS patient_sensitive_write_clinical ON public.patient_sensitive_identifiers;
CREATE POLICY patient_sensitive_write_clinical
  ON public.patient_sensitive_identifiers FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  );

-- [9] patient_id_reconciliations (append-only, written via reconcile_patient_identity)
DROP POLICY IF EXISTS patient_id_reconciliations_select_clinical ON public.patient_id_reconciliations;
CREATE POLICY patient_id_reconciliations_select_clinical
  ON public.patient_id_reconciliations FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('patients')
  );

-- [10] patient_verification_events
DROP POLICY IF EXISTS patient_verification_select_clinical ON public.patient_verification_events;
CREATE POLICY patient_verification_select_clinical
  ON public.patient_verification_events FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
    )
  );

DROP POLICY IF EXISTS patient_verification_insert_facility ON public.patient_verification_events;
CREATE POLICY patient_verification_insert_facility
  ON public.patient_verification_events FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
    )
    AND (facility_id IS NULL OR facility_id = public.fn_current_facility_id())
  );

-- [11] encounters (Longitudinal read across ALL participating facilities; facility-scoped creation; completed immutable)
DROP POLICY IF EXISTS encounters_select_longitudinal ON public.encounters;
CREATE POLICY encounters_select_longitudinal
  ON public.encounters FOR SELECT TO authenticated
  USING (
    deleted_at IS NULL
    AND public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
      OR (
        public.fn_has_permission('laboratory')
        AND facility_id = public.fn_current_facility_id()
        AND EXISTS (
          SELECT 1
          FROM public.lab_orders lo
          WHERE lo.encounter_id = encounters.id
            AND lo.facility_id = public.fn_current_facility_id()
        )
      )
      OR (
        public.fn_has_permission('pharmacy')
        AND facility_id = public.fn_current_facility_id()
        AND EXISTS (
          SELECT 1
          FROM public.pharmacy_orders po
          WHERE po.encounter_id = encounters.id
            AND po.facility_id = public.fn_current_facility_id()
        )
      )
    )
  );

DROP POLICY IF EXISTS encounters_insert_facility ON public.encounters;
CREATE POLICY encounters_insert_facility
  ON public.encounters FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('clinical_encounters')
    AND facility_id = public.fn_current_facility_id()
  );

DROP POLICY IF EXISTS encounters_update_open_facility ON public.encounters;
CREATE POLICY encounters_update_open_facility
  ON public.encounters FOR UPDATE TO authenticated
  USING (
    deleted_at IS NULL
    AND workflow_status = 'open'
    AND public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('laboratory')
      OR public.fn_has_permission('pharmacy')
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('laboratory')
      OR public.fn_has_permission('pharmacy')
    )
  );

-- [12] encounter_immunizations
DROP POLICY IF EXISTS encounter_immunizations_select_longitudinal ON public.encounter_immunizations;
CREATE POLICY encounter_immunizations_select_longitudinal
  ON public.encounter_immunizations FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
    )
  );

DROP POLICY IF EXISTS encounter_immunizations_write_facility ON public.encounter_immunizations;
CREATE POLICY encounter_immunizations_write_facility
  ON public.encounter_immunizations FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('clinical_encounters')
    AND facility_id = public.fn_current_facility_id()
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('clinical_encounters')
    AND facility_id = public.fn_current_facility_id()
  );

-- [13] encounter_amendments (append-only, longitudinal read)
DROP POLICY IF EXISTS encounter_amendments_select_longitudinal ON public.encounter_amendments;
CREATE POLICY encounter_amendments_select_longitudinal
  ON public.encounter_amendments FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('patients')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('referrals')
    )
  );

DROP POLICY IF EXISTS encounter_amendments_insert_facility ON public.encounter_amendments;
CREATE POLICY encounter_amendments_insert_facility
  ON public.encounter_amendments FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('clinical_encounters')
    AND facility_id = public.fn_current_facility_id()
  );

-- [14] lab_orders (facility-scoped operational queue)
DROP POLICY IF EXISTS lab_orders_facility_scoped ON public.lab_orders;
CREATE POLICY lab_orders_facility_scoped
  ON public.lab_orders FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('laboratory')
      OR public.fn_has_permission('clinical_encounters')
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('laboratory')
      OR public.fn_has_permission('clinical_encounters')
    )
  );

-- [15] lab_order_items (scoped via parent lab_order)
DROP POLICY IF EXISTS lab_order_items_facility_scoped ON public.lab_order_items;
CREATE POLICY lab_order_items_facility_scoped
  ON public.lab_order_items FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('laboratory')
      OR public.fn_has_permission('clinical_encounters')
    )
    AND EXISTS (
      SELECT 1
      FROM public.lab_orders lo
      WHERE lo.id = lab_order_items.lab_order_id
        AND lo.facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('laboratory')
      OR public.fn_has_permission('clinical_encounters')
    )
    AND EXISTS (
      SELECT 1
      FROM public.lab_orders lo
      WHERE lo.id = lab_order_items.lab_order_id
        AND lo.facility_id = public.fn_current_facility_id()
    )
  );

-- [16] pharmacy_orders (facility-scoped operational queue)
DROP POLICY IF EXISTS pharmacy_orders_facility_scoped ON public.pharmacy_orders;
CREATE POLICY pharmacy_orders_facility_scoped
  ON public.pharmacy_orders FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('pharmacy')
      OR public.fn_has_permission('clinical_encounters')
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
    AND (
      public.fn_has_permission('pharmacy')
      OR public.fn_has_permission('clinical_encounters')
    )
  );

-- [17] encounter_medication_orders (scoped via parent pharmacy_order)
DROP POLICY IF EXISTS encounter_medication_orders_facility_scoped ON public.encounter_medication_orders;
CREATE POLICY encounter_medication_orders_facility_scoped
  ON public.encounter_medication_orders FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('pharmacy')
      OR public.fn_has_permission('clinical_encounters')
    )
    AND EXISTS (
      SELECT 1
      FROM public.pharmacy_orders po
      WHERE po.id = encounter_medication_orders.pharmacy_order_id
        AND po.facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('pharmacy')
      OR public.fn_has_permission('clinical_encounters')
    )
    AND EXISTS (
      SELECT 1
      FROM public.pharmacy_orders po
      WHERE po.id = encounter_medication_orders.pharmacy_order_id
        AND po.facility_id = public.fn_current_facility_id()
    )
  );

-- [18] referrals (independent of longitudinal access; visible to sender & receiver facilities)
DROP POLICY IF EXISTS referrals_select_participating ON public.referrals;
CREATE POLICY referrals_select_participating
  ON public.referrals FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('referrals')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('patients')
    )
    AND (
      from_facility_id = public.fn_current_facility_id()
      OR to_facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS referrals_insert_sender ON public.referrals;
CREATE POLICY referrals_insert_sender
  ON public.referrals FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('referrals')
    AND from_facility_id = public.fn_current_facility_id()
  );

DROP POLICY IF EXISTS referrals_update_participating ON public.referrals;
CREATE POLICY referrals_update_participating
  ON public.referrals FOR UPDATE TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('referrals')
    AND (
      from_facility_id = public.fn_current_facility_id()
      OR to_facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('referrals')
    AND (
      from_facility_id = public.fn_current_facility_id()
      OR to_facility_id = public.fn_current_facility_id()
    )
  );

-- [19] referral_clinical_snapshots (scoped via parent referral)
DROP POLICY IF EXISTS referral_snapshots_select_participating ON public.referral_clinical_snapshots;
CREATE POLICY referral_snapshots_select_participating
  ON public.referral_clinical_snapshots FOR SELECT TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND (
      public.fn_has_permission('referrals')
      OR public.fn_has_permission('clinical_encounters')
      OR public.fn_has_permission('patients')
    )
    AND EXISTS (
      SELECT 1
      FROM public.referrals r
      WHERE r.id = referral_clinical_snapshots.referral_id
        AND (
          r.from_facility_id = public.fn_current_facility_id()
          OR r.to_facility_id = public.fn_current_facility_id()
        )
    )
  );

DROP POLICY IF EXISTS referral_snapshots_insert_sender ON public.referral_clinical_snapshots;
CREATE POLICY referral_snapshots_insert_sender
  ON public.referral_clinical_snapshots FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND public.fn_has_permission('referrals')
    AND EXISTS (
      SELECT 1
      FROM public.referrals r
      WHERE r.id = referral_clinical_snapshots.referral_id
        AND r.from_facility_id = public.fn_current_facility_id()
    )
  );

-- [20] surveillance_notifications
DROP POLICY IF EXISTS surveillance_select_scoped ON public.surveillance_notifications;
CREATE POLICY surveillance_select_scoped
  ON public.surveillance_notifications FOR SELECT TO authenticated
  USING (
    public.fn_current_role() IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin')
    OR (public.fn_current_role() = 'state_admin' AND state_id = public.fn_current_state_id())
    OR (public.fn_current_role() = 'lga_admin' AND lga_id = public.fn_current_lga_id())
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (
          public.fn_is_active_clinical_staff()
          AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
        )
      )
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS surveillance_insert_scoped ON public.surveillance_notifications;
CREATE POLICY surveillance_insert_scoped
  ON public.surveillance_notifications FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_current_role() IN ('supreme_admin', 'ncdc_admin')
    OR (
      public.fn_is_active_clinical_staff()
      AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS surveillance_update_scoped ON public.surveillance_notifications;
CREATE POLICY surveillance_update_scoped
  ON public.surveillance_notifications FOR UPDATE TO authenticated
  USING (
    public.fn_current_role() IN ('supreme_admin', 'ncdc_admin')
    OR (public.fn_current_role() = 'state_admin' AND state_id = public.fn_current_state_id())
    OR (public.fn_current_role() = 'lga_admin' AND lga_id = public.fn_current_lga_id())
  )
  WITH CHECK (
    public.fn_current_role() IN ('supreme_admin', 'ncdc_admin')
    OR (public.fn_current_role() = 'state_admin' AND state_id = public.fn_current_state_id())
    OR (public.fn_current_role() = 'lga_admin' AND lga_id = public.fn_current_lga_id())
  );

-- [21] surveillance_case_history
DROP POLICY IF EXISTS surveillance_history_select_scoped ON public.surveillance_case_history;
CREATE POLICY surveillance_history_select_scoped
  ON public.surveillance_case_history FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.surveillance_notifications sv
      WHERE sv.id = surveillance_case_history.surveillance_id
        AND (
          public.fn_current_role() IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin')
          OR (public.fn_current_role() = 'state_admin' AND sv.state_id = public.fn_current_state_id())
          OR (public.fn_current_role() = 'lga_admin' AND sv.lga_id = public.fn_current_lga_id())
          OR (
            (
              public.fn_current_role() = 'facility_admin'
              OR (
                public.fn_is_active_clinical_staff()
                AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
              )
            )
            AND sv.facility_id = public.fn_current_facility_id()
          )
        )
    )
  );

DROP POLICY IF EXISTS surveillance_history_insert_scoped ON public.surveillance_case_history;
CREATE POLICY surveillance_history_insert_scoped
  ON public.surveillance_case_history FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.surveillance_notifications sv
      WHERE sv.id = surveillance_case_history.surveillance_id
        AND (
          public.fn_current_role() IN ('supreme_admin', 'ncdc_admin')
          OR (public.fn_current_role() = 'state_admin' AND sv.state_id = public.fn_current_state_id())
          OR (public.fn_current_role() = 'lga_admin' AND sv.lga_id = public.fn_current_lga_id())
          OR (
            public.fn_is_active_clinical_staff()
            AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
            AND sv.facility_id = public.fn_current_facility_id()
          )
        )
    )
  );

-- [22] case_notifications
DROP POLICY IF EXISTS case_notifications_select_scoped ON public.case_notifications;
CREATE POLICY case_notifications_select_scoped
  ON public.case_notifications FOR SELECT TO authenticated
  USING (
    public.fn_current_role() IN ('supreme_admin', 'ncdc_admin')
    OR EXISTS (
      SELECT 1
      FROM public.facilities f
      WHERE f.id = case_notifications.facility_id
        AND (
          (public.fn_current_role() = 'state_admin' AND f.state_id = public.fn_current_state_id())
          OR (public.fn_current_role() = 'lga_admin' AND f.lga_id = public.fn_current_lga_id())
        )
    )
    OR (
      public.fn_is_active_clinical_staff()
      AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS case_notifications_insert_facility ON public.case_notifications;
CREATE POLICY case_notifications_insert_facility
  ON public.case_notifications FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND (public.fn_has_permission('reports_dashboards') OR public.fn_has_permission('clinical_encounters'))
    AND facility_id = public.fn_current_facility_id()
  );

-- [23] facility_health_metrics
DROP POLICY IF EXISTS facility_metrics_select_scoped ON public.facility_health_metrics;
CREATE POLICY facility_metrics_select_scoped
  ON public.facility_health_metrics FOR SELECT TO authenticated
  USING (
    public.fn_current_role() IN ('supreme_admin', 'fmoh_admin', 'ncdc_admin')
    OR EXISTS (
      SELECT 1
      FROM public.facilities f
      WHERE f.id = facility_health_metrics.facility_id
        AND (
          (public.fn_current_role() = 'state_admin' AND f.state_id = public.fn_current_state_id())
          OR (public.fn_current_role() = 'lga_admin' AND f.lga_id = public.fn_current_lga_id())
        )
    )
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (public.fn_is_active_clinical_staff() AND public.fn_has_permission('reports_dashboards'))
      )
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS facility_metrics_write_scoped ON public.facility_health_metrics;
CREATE POLICY facility_metrics_write_scoped
  ON public.facility_health_metrics FOR ALL TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR (
      public.fn_is_active_clinical_staff()
      AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('reports_dashboards'))
      AND facility_id = public.fn_current_facility_id()
    )
  )
  WITH CHECK (
    public.fn_current_role() = 'supreme_admin'
    OR (
      public.fn_is_active_clinical_staff()
      AND (public.fn_current_role() = 'oc' OR public.fn_has_permission('reports_dashboards'))
      AND facility_id = public.fn_current_facility_id()
    )
  );

-- [24] notifications (facility-scoped operational inbox)
DROP POLICY IF EXISTS notifications_facility_scoped ON public.notifications;
CREATE POLICY notifications_facility_scoped
  ON public.notifications FOR ALL TO authenticated
  USING (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
  )
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND facility_id = public.fn_current_facility_id()
  );

-- [25] share_logs
DROP POLICY IF EXISTS share_logs_select_scoped ON public.share_logs;
CREATE POLICY share_logs_select_scoped
  ON public.share_logs FOR SELECT TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR (
      public.fn_is_active_clinical_staff()
      AND (public.fn_has_permission('patients') OR public.fn_has_permission('clinical_encounters'))
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS share_logs_insert_facility ON public.share_logs;
CREATE POLICY share_logs_insert_facility
  ON public.share_logs FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_clinical_staff()
    AND (public.fn_has_permission('patients') OR public.fn_has_permission('clinical_encounters'))
    AND facility_id = public.fn_current_facility_id()
  );

-- [26] audit_logs (append-only)
DROP POLICY IF EXISTS audit_logs_select_scoped ON public.audit_logs;
CREATE POLICY audit_logs_select_scoped
  ON public.audit_logs FOR SELECT TO authenticated
  USING (
    public.fn_current_role() = 'supreme_admin'
    OR actor_id = public.fn_current_user_id()
    OR EXISTS (
      SELECT 1
      FROM public.facilities f
      WHERE f.id = audit_logs.facility_id
        AND (
          (public.fn_current_role() = 'state_admin' AND f.state_id = public.fn_current_state_id())
          OR (public.fn_current_role() = 'lga_admin' AND f.lga_id = public.fn_current_lga_id())
        )
    )
    OR (
      (
        public.fn_current_role() = 'facility_admin'
        OR (
          public.fn_is_active_clinical_staff()
          AND (
            public.fn_current_role() = 'oc'
            OR public.fn_has_permission('manage_staff')
            OR public.fn_has_permission('reports_dashboards')
          )
        )
      )
      AND facility_id = public.fn_current_facility_id()
    )
  );

DROP POLICY IF EXISTS audit_logs_insert_authenticated ON public.audit_logs;
CREATE POLICY audit_logs_insert_authenticated
  ON public.audit_logs FOR INSERT TO authenticated
  WITH CHECK (
    public.fn_is_active_user()
    AND (actor_id IS NULL OR actor_id = public.fn_current_user_id())
    AND (
      public.fn_current_role() IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin')
      OR facility_id IS NULL
      OR facility_id = public.fn_current_facility_id()
    )
  );

-- [27] sync_idempotency_log (written via register_sync_idempotency RPC)
DROP POLICY IF EXISTS sync_idempotency_select_supreme ON public.sync_idempotency_log;
CREATE POLICY sync_idempotency_select_supreme
  ON public.sync_idempotency_log FOR SELECT TO authenticated
  USING (public.fn_current_role() = 'supreme_admin');
