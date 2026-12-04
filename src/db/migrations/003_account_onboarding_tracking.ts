import type { SqliteMigration } from './001_initial_schema';

/**
 * Local SQLite Schema v3:
 * Tracks invitation lifecycle, onboarding completion, and password setup/update
 * metadata on `user_accounts_cache` cleanly in parity with Supabase `user_accounts`.
 */
export const MIGRATION_003_ACCOUNT_ONBOARDING_TRACKING: SqliteMigration = {
  version: 3,
  name: '003_account_onboarding_tracking',
  statements: [
    `ALTER TABLE user_accounts_cache ADD COLUMN invitation_status TEXT NOT NULL DEFAULT 'not_sent' CHECK (invitation_status IN ('not_sent', 'invited', 'accepted', 'completed'));`,
    `ALTER TABLE user_accounts_cache ADD COLUMN invited_at TEXT NULL;`,
    `ALTER TABLE user_accounts_cache ADD COLUMN onboarding_completed_at TEXT NULL;`,
    `ALTER TABLE user_accounts_cache ADD COLUMN password_updated_at TEXT NULL;`,
    `ALTER TABLE user_accounts_cache ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;`,
  ],
};
