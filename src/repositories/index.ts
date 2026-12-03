import { bootstrapSqliteMigration } from '../db/legacyMigration';
import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient, type SqliteDiagnostics } from '../db/sqliteClient';
import { adminGeoRepository } from './adminGeoRepository';
import { auditRepository } from './auditRepository';
import { authCacheRepository } from './authCacheRepository';
import { encounterRepository } from './encounterRepository';
import { outboxRepository } from './outboxRepository';
import { patientRepository } from './patientRepository';
import { queueRepository } from './queueRepository';
import { referralRepository } from './referralRepository';
import {
  loadCareSyncStateFromSqlite,
  persistLocalSyncCompletionToSqlite,
  resetSqliteDemoDatabase,
} from './stateHydrator';
import { surveillanceRepository } from './surveillanceRepository';

export * from './types';
export {
  adminGeoRepository,
  auditRepository,
  authCacheRepository,
  bootstrapSqliteMigration,
  encounterRepository,
  loadCareSyncStateFromSqlite,
  outboxRepository,
  patientRepository,
  persistLocalSyncCompletionToSqlite,
  platformKeyProvider,
  queueRepository,
  referralRepository,
  resetSqliteDemoDatabase,
  sqliteClient,
  surveillanceRepository,
};

export interface LocalDatabaseHealthReport {
  diagnostics: SqliteDiagnostics;
  recoveredInFlightOutboxCount: number;
  outboxCounts: {
    pending: number;
    conflict: number;
    failed: number;
  };
}

export async function initializeLocalDatabase(): Promise<SqliteDiagnostics> {
  await sqliteClient.initialize();
  await outboxRepository.recoverInterruptedInFlight();
  return sqliteClient.getDiagnostics();
}

export async function verifyLocalStage1Health(): Promise<LocalDatabaseHealthReport> {
  await sqliteClient.initialize();
  const recoveredInFlightOutboxCount = await outboxRepository.recoverInterruptedInFlight();
  const diagnostics = await sqliteClient.getDiagnostics();
  const outboxCounts = await outboxRepository.getCounts();

  return {
    diagnostics,
    recoveredInFlightOutboxCount,
    outboxCounts,
  };
}
