import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient, type SqliteDbExecutor } from '../db/sqliteClient';
import type { ShareLogEntry } from '../types/caresync';
import { generatePatientUuid } from '../utils/patientIdentity';
import { enqueueOutboxMutation } from './outboxRepository';

export interface AuditLogInput {
  actorId?: string;
  actorName: string;
  facilityId?: string;
  actionType: string;
  entityTable: string;
  entityId: string;
  summary: string;
  metadata?: Record<string, unknown>;
}

export interface AuditLogRecord {
  id: string;
  actorId: string | null;
  actorName: string;
  facilityId: string | null;
  actionType: string;
  entityTable: string;
  entityId: string;
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export async function insertAuditLogTx(
  tx: SqliteDbExecutor,
  entry: AuditLogInput,
  enqueueSync = true
): Promise<string> {
  const id = generatePatientUuid();
  const createdAt = new Date().toISOString();
  const originDeviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();
  const metadataJson = JSON.stringify(entry.metadata || {});

  await tx.run(
    `INSERT INTO audit_logs (
      id, actor_id, actor_name, facility_id, action_type, entity_table,
      entity_id, summary, metadata_json, created_at, origin_device_id, idempotency_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      id,
      entry.actorId || null,
      entry.actorName,
      entry.facilityId || null,
      entry.actionType,
      entry.entityTable,
      entry.entityId,
      entry.summary,
      metadataJson,
      createdAt,
      originDeviceId,
      id,
    ]
  );

  if (enqueueSync) {
    await enqueueOutboxMutation(tx, {
      idempotencyKey: id,
      entityTable: 'audit_logs',
      entityId: id,
      operation: 'upsert',
      payload: {
        id,
        actor_id: entry.actorId || null,
        actor_name: entry.actorName,
        facility_id: entry.facilityId || null,
        action_type: entry.actionType,
        entity_table: entry.entityTable,
        entity_id: entry.entityId,
        summary: entry.summary,
        metadata: entry.metadata || {},
        created_at: createdAt,
        origin_device_id: originDeviceId,
      },
      dependencyTier: 7,
    });
  }

  return id;
}

export const auditRepository = {
  async log(entry: AuditLogInput, enqueueSync = true): Promise<string> {
    return sqliteClient.withTransaction((tx) => insertAuditLogTx(tx, entry, enqueueSync));
  },

  async listRecent(limit = 50): Promise<AuditLogRecord[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT ?;`,
      [limit]
    );
    return rows.map((r) => ({
      id: String(r.id),
      actorId: r.actor_id ? String(r.actor_id) : null,
      actorName: String(r.actor_name),
      facilityId: r.facility_id ? String(r.facility_id) : null,
      actionType: String(r.action_type),
      entityTable: String(r.entity_table),
      entityId: String(r.entity_id),
      summary: String(r.summary),
      metadata: JSON.parse(String(r.metadata_json || '{}')) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  },

  async recordShare(entry: {
    patientId?: string;
    patientName: string;
    facilityId?: string;
    channel: string;
    target: string;
    reason: string;
    displayTime: string;
    actorId?: string;
    actorName: string;
  }): Promise<ShareLogEntry> {
    const id = generatePatientUuid();
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO share_logs (
          id, patient_id, patient_name, facility_id, channel, target, reason, display_time, shared_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          id,
          entry.patientId || null,
          entry.patientName,
          entry.facilityId || null,
          entry.channel,
          entry.target,
          entry.reason,
          entry.displayTime,
          now,
          id,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: id,
        entityTable: 'share_logs',
        entityId: id,
        operation: 'upsert',
        payload: {
          id,
          patient_id: entry.patientId || null,
          patient_name: entry.patientName,
          facility_id: entry.facilityId || null,
          channel: entry.channel,
          target: entry.target,
          reason: entry.reason,
          shared_at: now,
        },
        dependencyTier: 7,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: entry.actorId,
          actorName: entry.actorName,
          facilityId: entry.facilityId,
          actionType: 'SHARE_PATIENT_HISTORY',
          entityTable: 'patients',
          entityId: entry.patientId || entry.patientName,
          summary: `${entry.actorName} shared ${entry.patientName} summary via ${entry.channel}`,
          metadata: { channel: entry.channel, target: entry.target, reason: entry.reason },
        },
        true
      );
    });

    return {
      uid: id,
      patientName: entry.patientName,
      channel: entry.channel,
      target: entry.target,
      reason: entry.reason,
      time: entry.displayTime,
    };
  },

  async listShareLogs(limit = 50): Promise<ShareLogEntry[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM share_logs ORDER BY shared_at DESC LIMIT ?;`,
      [limit]
    );
    return rows.map((r) => ({
      uid: String(r.id),
      patientName: String(r.patient_name),
      channel: String(r.channel),
      target: String(r.target),
      reason: String(r.reason),
      time: String(r.display_time),
    }));
  },
};
