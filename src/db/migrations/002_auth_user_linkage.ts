import type { SqliteMigration } from './001_initial_schema';

/**
 * Local SQLite Schema v2:
 * Adds Supabase Auth linkage metadata (`auth_user_id`, `auth_login_email`) to
 * `user_accounts_cache` so online Supabase Auth sessions reconcile cleanly with
 * offline PBKDF2-verified staff credentials without storing plaintext secrets.
 */
export const MIGRATION_002_AUTH_USER_LINKAGE: SqliteMigration = {
  version: 2,
  name: '002_auth_user_linkage',
  statements: [
    `ALTER TABLE user_accounts_cache ADD COLUMN auth_user_id TEXT NULL;`,
    `ALTER TABLE user_accounts_cache ADD COLUMN auth_login_email TEXT NULL;`,
    `CREATE UNIQUE INDEX IF NOT EXISTS uq_users_auth_user_id
       ON user_accounts_cache (auth_user_id)
       WHERE auth_user_id IS NOT NULL;`,
    `CREATE INDEX IF NOT EXISTS idx_users_auth_login_email
       ON user_accounts_cache (LOWER(auth_login_email))
       WHERE auth_login_email IS NOT NULL;`,
  ],
};
