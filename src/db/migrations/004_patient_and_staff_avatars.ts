import type { SqliteMigration } from './001_initial_schema';

/**
 * Local SQLite Schema v4:
 * Adds optional compressed avatar data URL storage (`avatar_url`) for both
 * patients and staff/admin user accounts so photos work offline-first.
 */
export const MIGRATION_004_PATIENT_AND_STAFF_AVATARS: SqliteMigration = {
  version: 4,
  name: '004_patient_and_staff_avatars',
  statements: [
    `ALTER TABLE patients ADD COLUMN avatar_url TEXT NULL;`,
    `ALTER TABLE user_accounts_cache ADD COLUMN avatar_url TEXT NULL;`,
  ],
};
