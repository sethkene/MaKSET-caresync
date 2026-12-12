-- Additive migration: Patient & Staff profile avatars with two-way sync
-- Safe to run multiple times (idempotent).
-- Note: Lab & imaging scan photos sync automatically inside encounters.clinical_details_json,
-- so this single SQL script is all you need in Supabase.

ALTER TABLE public.patients
  ADD COLUMN IF NOT EXISTS avatar_url TEXT NULL;

ALTER TABLE public.user_accounts
  ADD COLUMN IF NOT EXISTS avatar_url TEXT NULL;

-- Allow authenticated staff/admins to update their own profile photo on public.user_accounts
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'user_accounts'
      AND policyname = 'Users can update own avatar'
  ) THEN
    CREATE POLICY "Users can update own avatar"
      ON public.user_accounts
      FOR UPDATE
      USING (auth_user_id = auth.uid())
      WITH CHECK (auth_user_id = auth.uid());
  END IF;
END $$;
