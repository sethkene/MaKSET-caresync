import { sqliteClient, type SqliteDbExecutor } from '../db/sqliteClient';
import { generatePatientUuid } from '../utils/patientIdentity';
import type { OutboxEnqueueInput, OutboxEntry, OutboxStatus } from './types';

function mapOutboxRow(row: Record<string, unknown>): OutboxEntry {
  return {
    id: Number(row.id),
    idempotencyKey: String(row.idempotency_key),
    entityTable: String(row.entity_table),
    entityId: String(row.entity_id),
    operation: row.operation as OutboxEntry['operation'],
    payloadJson: String(row.payload_json),
    baseSyncVersion: Number(row.base_sync_version ?? 0),
    dependencyTier: Number(row.dependency_tier ?? 5),
    status: row.status as OutboxStatus,
    retryCount: Number(row.retry_count ?? 0),
    nextRetryAt: row.next_retry_at ? String(row.next_retry_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function enqueueOutboxMutation(
  tx: SqliteDbExecutor,
  input: OutboxEnqueueInput
): Promise<string> {
  const now = new Date().toISOString();
  const idempotencyKey = input.idempotencyKey || generatePatientUuid();
  await tx.run(
    `INSERT INTO local_sync_outbox (
      idempotency_key, entity_table, entity_id, operation, payload_json,
      base_sync_version, dependency_tier, status, retry_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?);`,
    [
      idempotencyKey,
      input.entityTable,
      input.entityId,
      input.operation,
      JSON.stringify(input.payload),
      input.baseSyncVersion ?? 0,
      input.dependencyTier,
      now,
      now,
    ]
  );
  return idempotencyKey;
}

export const outboxRepository = {
  async recoverInterruptedInFlight(): Promise<number> {
    const res = await sqliteClient.run(
      `UPDATE local_sync_outbox
         SET status = 'pending', updated_at = ?
       WHERE status = 'in_flight';`,
      [new Date().toISOString()]
    );
    return res.changes?.changes ?? 0;
  },

  async listPendingBatch(limit = 25): Promise<OutboxEntry[]> {
    const now = new Date().toISOString();
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM local_sync_outbox
       WHERE status = 'pending'
         AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY dependency_tier ASC, id ASC
       LIMIT ?;`,
      [now, limit]
    );
    return rows.map(mapOutboxRow);
  },

  async listConflicts(): Promise<OutboxEntry[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM local_sync_outbox WHERE status = 'conflict' ORDER BY id ASC;`
    );
    return rows.map(mapOutboxRow);
  },

  async markInFlight(id: number): Promise<void> {
    await sqliteClient.run(
      `UPDATE local_sync_outbox SET status = 'in_flight', updated_at = ? WHERE id = ?;`,
      [new Date().toISOString(), id]
    );
  },

  async markSyncedAndRemove(id: number): Promise<void> {
    await sqliteClient.run(`DELETE FROM local_sync_outbox WHERE id = ?;`, [id]);
  },

  async markRetryLater(id: number, errorMessage: string, retryDelayMs: number): Promise<void> {
    const now = new Date();
    const nextRetry = new Date(now.getTime() + retryDelayMs).toISOString();
    await sqliteClient.run(
      `UPDATE local_sync_outbox
         SET status = 'pending',
             retry_count = retry_count + 1,
             next_retry_at = ?,
             last_error = ?,
             updated_at = ?
       WHERE id = ?;`,
      [nextRetry, errorMessage, now.toISOString(), id]
    );
  },

  async markConflict(id: number, reason: string): Promise<void> {
    await sqliteClient.run(
      `UPDATE local_sync_outbox
         SET status = 'conflict',
             last_error = ?,
             updated_at = ?
       WHERE id = ?;`,
      [reason, new Date().toISOString(), id]
    );
  },

  async removeById(id: number): Promise<void> {
    await sqliteClient.run(`DELETE FROM local_sync_outbox WHERE id = ?;`, [id]);
  },

  async removeForEntity(
    entityTable: string,
    entityId: string,
    operation?: OutboxEntry['operation']
  ): Promise<void> {
    if (operation) {
      await sqliteClient.run(
        `DELETE FROM local_sync_outbox WHERE entity_table = ? AND entity_id = ? AND operation = ?;`,
        [entityTable, entityId, operation]
      );
      return;
    }
    await sqliteClient.run(
      `DELETE FROM local_sync_outbox WHERE entity_table = ? AND entity_id = ?;`,
      [entityTable, entityId]
    );
  },

  async resetConflictToPending(id: number): Promise<void> {
    await sqliteClient.run(
      `UPDATE local_sync_outbox
         SET status = 'pending',
             retry_count = 0,
             next_retry_at = NULL,
             last_error = NULL,
             updated_at = ?
       WHERE id = ?;`,
      [new Date().toISOString(), id]
    );
  },

  async listIssues(): Promise<OutboxEntry[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM local_sync_outbox
       WHERE status IN ('conflict', 'failed')
       ORDER BY updated_at DESC, id DESC;`
    );
    return rows.map(mapOutboxRow);
  },

  async resetAllIssuesToPending(): Promise<number> {
    const res = await sqliteClient.run(
      `UPDATE local_sync_outbox
         SET status = 'pending',
             retry_count = 0,
             next_retry_at = NULL,
             last_error = NULL,
             updated_at = ?
       WHERE status IN ('conflict', 'failed');`,
      [new Date().toISOString()]
    );
    return res.changes?.changes ?? 0;
  },

  async getCounts(): Promise<{ pending: number; conflict: number; failed: number }> {
    const rows = await sqliteClient.query<{ status: OutboxStatus; cnt: number }>(
      `SELECT status, COUNT(*) AS cnt FROM local_sync_outbox GROUP BY status;`
    );
    const counts = { pending: 0, conflict: 0, failed: 0 };
    for (const r of rows) {
      if (r.status === 'pending' || r.status === 'in_flight') counts.pending += Number(r.cnt);
      if (r.status === 'conflict') counts.conflict += Number(r.cnt);
      if (r.status === 'failed') counts.failed += Number(r.cnt);
    }
    return counts;
  },
};
