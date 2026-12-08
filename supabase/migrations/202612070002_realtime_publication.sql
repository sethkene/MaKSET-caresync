-- ============================================================================
-- MaKSET Migration: Enable Supabase Realtime for Operational Tables
-- Idempotently adds clinical workflow, notification, surveillance, and global
-- settings tables to the `supabase_realtime` publication. All Realtime events
-- remain strictly enforced by existing Postgres Row Level Security policies.
-- ============================================================================

DO $$
DECLARE
  v_tables text[] := ARRAY[
    'system_settings',
    'referrals',
    'lab_orders',
    'pharmacy_orders',
    'surveillance_notifications',
    'notifications'
  ];
  v_tbl text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_tbl
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I;', v_tbl);
      END IF;
    END LOOP;
  END IF;
END;
$$;
