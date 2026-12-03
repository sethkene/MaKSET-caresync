-- ============================================================================
-- MaKSET Supabase PostgreSQL Schema — Migration 003: Strict Default-Deny RLS
-- Stage 3: Row Level Security Lockdown (No public or anonymous clinical access)
-- ============================================================================
-- Stage 4 will introduce authenticated Supabase Auth claims, role-based least-
-- privilege policies, and controlled RPC grants once auth workflows are tested.
-- Until then, every table has RLS enabled with zero permissive policies and
-- explicit privilege revocations for PUBLIC, anon, and authenticated roles.
-- ============================================================================

DO $$
DECLARE
  tbl text;
  rls_tables text[] := ARRAY[
    'states',
    'lgas',
    'facilities',
    'device_registrations',
    'system_settings',
    'user_accounts',
    'patients',
    'patient_sensitive_identifiers',
    'patient_id_reconciliations',
    'patient_verification_events',
    'encounters',
    'encounter_immunizations',
    'encounter_amendments',
    'lab_orders',
    'lab_order_items',
    'pharmacy_orders',
    'encounter_medication_orders',
    'referrals',
    'referral_clinical_snapshots',
    'surveillance_notifications',
    'surveillance_case_history',
    'case_notifications',
    'facility_health_metrics',
    'notifications',
    'share_logs',
    'audit_logs',
    'sync_idempotency_log'
  ];
BEGIN
  FOREACH tbl IN ARRAY rls_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated;', tbl);
  END LOOP;
END;
$$;

-- Protect Digital Health ID sequence from direct client consumption
REVOKE ALL ON SEQUENCE public.digital_health_id_seq FROM PUBLIC, anon, authenticated;

-- Lock down SECURITY DEFINER RPCs and trigger functions until Stage 4 auth policies are active
REVOKE ALL ON FUNCTION public.fn_bump_sync_metadata() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_protect_completed_encounters() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_block_append_only_mutation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_enforce_monotonic_referral_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.allocate_confirmed_short_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reconcile_patient_identity(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.search_longitudinal_patients(text, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_patient_longitudinal_record(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.amend_completed_encounter(text, text, text, text, text, jsonb, jsonb, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.register_sync_idempotency(text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.pull_incremental_changes(timestamptz, text, integer) FROM PUBLIC, anon, authenticated;

-- Explicitly forbid future default privileges from granting anon/authenticated access
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;
