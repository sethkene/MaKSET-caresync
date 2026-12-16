-- ============================================================================
-- MaKSET Security Hardening Migration (2026-12-13)
-- ============================================================================
-- 1. Replaces the overly broad row-level UPDATE policy ("Users can update own
--    avatar") on public.user_accounts with a dedicated column-locked RPC
--    `public.update_my_avatar(p_avatar_url text)` that validates the image URL
--    / data URI and updates ONLY `avatar_url` for the caller's own active row.
--    (Also allows regular staff to sync their own profile photo cleanly while
--    preserving trg_guard_user_account_mutation against privilege escalation.)
-- 2. Hardens `public.verify_staff_onboarding_facility` so rate-limit bucketing
--    uses the server-observed client IP instead of trusting a caller-supplied
--    `p_device_fingerprint` string.
-- ============================================================================

-- 1. Drop overly broad self-update RLS policy on public.user_accounts
DROP POLICY IF EXISTS "Users can update own avatar" ON public.user_accounts;

-- 2. Column-locked RPC for updating ONLY the signed-in user's own avatar_url
CREATE OR REPLACE FUNCTION public.update_my_avatar(
  p_avatar_url text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean text := nullif(btrim(coalesce(p_avatar_url, '')), '');
  v_account_id text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.'
      USING ERRCODE = '42501';
  END IF;

  IF v_clean IS NOT NULL THEN
    IF char_length(v_clean) > 400000 THEN
      RAISE EXCEPTION 'Profile photo exceeds maximum allowed size.'
        USING ERRCODE = '22023';
    END IF;

    IF NOT (
      v_clean ~ '^https://[^\s]+$'
      OR v_clean ~ '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
    ) THEN
      RAISE EXCEPTION 'Profile photo must be a valid HTTPS image URL or base64 JPEG/PNG/WebP image.'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.user_accounts
     SET avatar_url = v_clean
   WHERE auth_user_id = v_uid
     AND deleted_at IS NULL
     AND status = 'Active'
  RETURNING id INTO v_account_id;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'No active MaKSET account found for this session.'
      USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'accountId', v_account_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_my_avatar(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_my_avatar(text) TO authenticated;

-- 3. Harden verify_staff_onboarding_facility rate-limit bucketing (server IP first)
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
  v_client_ip text := coalesce(host(inet_client_addr()), 'unknown');
  v_bucket text;
  v_bucket_failures integer := 0;
  v_email_failures integer := 0;
  v_acc public.user_accounts%ROWTYPE;
  v_fac public.facilities%ROWTYPE;
  v_generic_error constant text :=
    'Unable to verify a matching active staff registration. Check your registered email address and full name, or contact your Officer-in-Charge / Administrator.';
BEGIN
  v_email_hash := encode(sha256(convert_to(v_clean_email, 'UTF8')), 'hex');
  -- Always key rate-limiting by server-observed client IP (and auth uid when signed in),
  -- never allowing a caller-supplied device fingerprint to bypass rate limits.
  v_bucket := encode(
    sha256(
      convert_to(
        coalesce(v_uid::text, 'anon') || '|' || v_client_ip,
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
