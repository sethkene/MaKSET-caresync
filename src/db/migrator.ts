import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import { LOCAL_MIGRATIONS, type SqliteMigration } from './migrations/001_initial_schema';
import { MIGRATION_002_AUTH_USER_LINKAGE } from './migrations/002_auth_user_linkage';
import { MIGRATION_003_ACCOUNT_ONBOARDING_TRACKING } from './migrations/003_account_onboarding_tracking';
import { MIGRATION_004_PATIENT_AND_STAFF_AVATARS } from './migrations/004_patient_and_staff_avatars';

const DEFAULT_MIGRATIONS: SqliteMigration[] = [
  ...LOCAL_MIGRATIONS,
  MIGRATION_002_AUTH_USER_LINKAGE,
  MIGRATION_003_ACCOUNT_ONBOARDING_TRACKING,
  MIGRATION_004_PATIENT_AND_STAFF_AVATARS,
];

export interface MigrationExecutionReport {
  appliedVersions: number[];
  currentVersion: number;
  foreignKeyViolations: number;
}

export async function runSqliteMigrations(
  db: SQLiteDBConnection,
  onPersistWebStore?: () => Promise<void>,
  migrations: SqliteMigration[] = DEFAULT_MIGRATIONS
): Promise<MigrationExecutionReport> {
  await db.execute('PRAGMA foreign_keys = ON;', false);

  await db.execute(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );`,
    false
  );

  const appliedRes = await db.query(
    'SELECT version FROM schema_migrations ORDER BY version ASC;'
  );
  const appliedSet = new Set<number>(
    (appliedRes.values || []).map((row) => Number(row.version))
  );

  const newlyApplied: number[] = [];
  const ordered = [...migrations].sort((a, b) => a.version - b.version);

  for (const migration of ordered) {
    if (appliedSet.has(migration.version)) {
      continue;
    }

    await db.beginTransaction();
    try {
      for (const stmt of migration.statements) {
        await db.execute(stmt, false);
      }
      await db.run(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?);',
        [migration.version, migration.name, new Date().toISOString()],
        false
      );
      await db.commitTransaction();
      newlyApplied.push(migration.version);
    } catch (error) {
      await db.rollbackTransaction().catch(() => {});
      throw error;
    }
  }

  if (newlyApplied.length > 0 && onPersistWebStore) {
    await onPersistWebStore();
  }

  const fkCheck = await db.query('PRAGMA foreign_key_check;');
  const latestVersion = ordered.length > 0 ? ordered[ordered.length - 1].version : 0;

  return {
    appliedVersions: newlyApplied,
    currentVersion: latestVersion,
    foreignKeyViolations: (fkCheck.values || []).length,
  };
}
