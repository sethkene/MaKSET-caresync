import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import type { Patient, Referral } from '../types/caresync';
import { generatePatientUuid } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';
import { createNotificationTx } from './queueRepository';

const STATUS_RANK: Record<Referral['status'], number> = {
  Queued: 1,
  Delivered: 2,
  Accepted: 3,
  Completed: 4,
};

function mapReferralRow(row: Record<string, unknown>): Referral {
  return {
    id: String(row.id),
    patientId: String(row.patient_id),
    patientName: String(row.patient_name),
    from: String(row.from_facility_name),
    fromFacilityId: String(row.from_facility_id),
    to: String(row.to_facility_name),
    toFacilityId: String(row.to_facility_id),
    reason: String(row.reason),
    urgency: row.urgency as Referral['urgency'],
    treatmentGiven: String(row.treatment_given ?? ''),
    summaryLines: JSON.parse(String(row.summary_lines_json || '[]')) as string[],
    status: row.status as Referral['status'],
    time: String(row.display_time),
    feedback: String(row.feedback ?? ''),
    autoAcceptPrompted: Number(row.auto_accept_prompted) === 1,
    acceptedAt: row.accepted_at ? String(row.accepted_at) : undefined,
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
  };
}

export const referralRepository = {
  async listAll(): Promise<Referral[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM referrals ORDER BY created_at DESC;`
    );
    return rows.map(mapReferralRow);
  },

  async listOutgoing(fromFacilityId: string): Promise<Referral[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM referrals WHERE from_facility_id = ? ORDER BY created_at DESC;`,
      [fromFacilityId]
    );
    return rows.map(mapReferralRow);
  },

  async listIncoming(toFacilityId: string): Promise<Referral[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM referrals WHERE to_facility_id = ? ORDER BY created_at DESC;`,
      [toFacilityId]
    );
    return rows.map(mapReferralRow);
  },

  async listByPatient(patientId: string): Promise<Referral[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM referrals WHERE patient_id = ? ORDER BY created_at DESC;`,
      [patientId]
    );
    return rows.map(mapReferralRow);
  },

  async createReferral(input: {
    id?: string;
    referralCode?: string;
    patient: Patient;
    originEncounterId?: string;
    fromFacilityId: string;
    fromFacilityName: string;
    toFacilityId: string;
    toFacilityName: string;
    reason: string;
    urgency: Referral['urgency'];
    treatmentGiven: string;
    summaryLines: string[];
    displayTime: string;
    initialStatus?: Referral['status'];
    actorId?: string;
    actorName: string;
  }): Promise<Referral> {
    const id = input.id || generatePatientUuid();
    const referralCode =
      input.referralCode || `REF-${Math.floor(1000 + Math.random() * 9000)}`;
    const now = new Date().toISOString();
    const status: Referral['status'] = input.initialStatus || 'Queued';
    const deviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO referrals (
          id, referral_code, patient_id, patient_name, origin_encounter_id,
          from_facility_id, from_facility_name, to_facility_id, to_facility_name,
          reason, urgency, treatment_given, summary_lines_json, status, display_time,
          feedback, auto_accept_prompted, created_at, client_updated_at, sync_version,
          origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?, 1, ?, ?);`,
        [
          id,
          referralCode,
          input.patient.id,
          input.patient.name,
          input.originEncounterId || null,
          input.fromFacilityId,
          input.fromFacilityName,
          input.toFacilityId,
          input.toFacilityName,
          input.reason,
          input.urgency,
          input.treatmentGiven,
          JSON.stringify(input.summaryLines || []),
          status,
          input.displayTime,
          now,
          now,
          deviceId,
          id,
        ]
      );

      await tx.run(
        `INSERT INTO referral_clinical_snapshots (
          referral_id, patient_short_id, patient_name, sex, age_label,
          blood_group, allergies, clinical_summary_json, captured_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          id,
          input.patient.shortId || input.patient.id,
          input.patient.name,
          input.patient.sex,
          input.patient.age,
          input.patient.bloodGroup || 'Unknown',
          input.patient.allergies || '',
          JSON.stringify({
            reason: input.reason,
            urgency: input.urgency,
            treatmentGiven: input.treatmentGiven,
            summaryLines: input.summaryLines,
          }),
          now,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: id,
        entityTable: 'referrals',
        entityId: id,
        operation: 'upsert',
        payload: {
          id,
          referral_code: referralCode,
          patient_id: input.patient.id,
          patient_name: input.patient.name,
          origin_encounter_id: input.originEncounterId || null,
          from_facility_id: input.fromFacilityId,
          from_facility_name: input.fromFacilityName,
          to_facility_id: input.toFacilityId,
          to_facility_name: input.toFacilityName,
          reason: input.reason,
          urgency: input.urgency,
          treatment_given: input.treatmentGiven,
          summary_lines: input.summaryLines,
          status,
          snapshot: {
            patient_short_id: input.patient.shortId || input.patient.id,
            patient_name: input.patient.name,
            sex: input.patient.sex,
            age_label: input.patient.age,
            blood_group: input.patient.bloodGroup || 'Unknown',
            allergies: input.patient.allergies || '',
          },
          created_at: now,
          client_updated_at: now,
        },
        baseSyncVersion: 0,
        dependencyTier: 5,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.actorId,
          actorName: input.actorName,
          facilityId: input.fromFacilityId,
          actionType: 'CREATE_REFERRAL',
          entityTable: 'referrals',
          entityId: id,
          summary: `${input.actorName} referred ${input.patient.name} from ${input.fromFacilityName} to ${input.toFacilityName} (${input.urgency})`,
        },
        true
      );
    });

    return {
      id,
      patientId: input.patient.id,
      patientName: input.patient.name,
      from: input.fromFacilityName,
      fromFacilityId: input.fromFacilityId,
      to: input.toFacilityName,
      toFacilityId: input.toFacilityId,
      reason: input.reason,
      urgency: input.urgency,
      treatmentGiven: input.treatmentGiven,
      summaryLines: input.summaryLines,
      status,
      time: input.displayTime,
      feedback: '',
      autoAcceptPrompted: false,
    };
  },

  async promptAutoAccept(referralId: string): Promise<void> {
    await sqliteClient.run(
      `UPDATE referrals SET auto_accept_prompted = 1, client_updated_at = ? WHERE id = ?;`,
      [new Date().toISOString(), referralId]
    );
  },

  async acceptReferral(
    referralId: string,
    actor: {
      actorId?: string;
      actorName: string;
      facilityId: string;
      displayTime: string;
      notifyMessage?: string;
    }
  ): Promise<void> {
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const rows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM referrals WHERE id = ? LIMIT 1;`,
        [referralId]
      );
      if (rows.length === 0) {
        throw new Error(`Referral not found: ${referralId}`);
      }
      const ref = rows[0];
      const currentStatus = ref.status as Referral['status'];
      if (STATUS_RANK[currentStatus] > STATUS_RANK.Accepted) {
        return; // Monotonic guard: do not downgrade Completed back to Accepted
      }

      const nextVersion = Number(ref.sync_version ?? 1) + 1;
      await tx.run(
        `UPDATE referrals
           SET status = 'Accepted',
               accepted_at = COALESCE(accepted_at, ?),
               auto_accept_prompted = 1,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [actor.displayTime, now, nextVersion, referralId]
      );

      if (actor.notifyMessage) {
        await createNotificationTx(tx, {
          facilityId: String(ref.from_facility_id),
          kind: 'ref',
          patientId: String(ref.patient_id),
          patientName: String(ref.patient_name),
          referralId,
          message: actor.notifyMessage,
          displayTime: actor.displayTime,
        });
      }

      await enqueueOutboxMutation(tx, {
        entityTable: 'referrals',
        entityId: referralId,
        operation: 'status_transition',
        payload: {
          id: referralId,
          status: 'Accepted',
          accepted_at: now,
          client_updated_at: now,
        },
        baseSyncVersion: Number(ref.sync_version ?? 1),
        dependencyTier: 5,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId,
          actionType: 'ACCEPT_REFERRAL',
          entityTable: 'referrals',
          entityId: referralId,
          summary: `${actor.actorName} accepted incoming referral for ${String(ref.patient_name)}`,
        },
        true
      );
    });
  },

  async submitReferralFeedback(
    referralId: string,
    outcome: string,
    note: string,
    actor: {
      actorId?: string;
      actorName: string;
      facilityId: string;
      displayTime: string;
      closedByRole?: 'receiving' | 'referring';
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const feedback = note.trim() ? `${outcome} — ${note.trim()}` : outcome;
    const closedByRole = actor.closedByRole || 'receiving';

    await sqliteClient.withTransaction(async (tx) => {
      const rows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM referrals WHERE id = ? LIMIT 1;`,
        [referralId]
      );
      if (rows.length === 0) {
        throw new Error(`Referral not found: ${referralId}`);
      }
      const ref = rows[0];
      const nextVersion = Number(ref.sync_version ?? 1) + 1;

      await tx.run(
        `UPDATE referrals
           SET status = 'Completed',
               feedback = ?,
               completed_at = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [feedback, actor.displayTime, now, nextVersion, referralId]
      );

      await createNotificationTx(tx, {
        facilityId: String(ref.from_facility_id),
        kind: 'ref',
        patientId: String(ref.patient_id),
        patientName: String(ref.patient_name),
        referralId,
        message:
          closedByRole === 'receiving'
            ? `Referral feedback for ${String(ref.patient_name)} (${String(ref.to_facility_name)}): ${feedback}`
            : `Referral closed for ${String(ref.patient_name)} (${String(ref.to_facility_name)}): ${feedback}`,
        displayTime: actor.displayTime,
      });

      await enqueueOutboxMutation(tx, {
        entityTable: 'referrals',
        entityId: referralId,
        operation: 'status_transition',
        payload: {
          id: referralId,
          status: 'Completed',
          feedback,
          completed_at: now,
          client_updated_at: now,
        },
        baseSyncVersion: Number(ref.sync_version ?? 1),
        dependencyTier: 5,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId,
          actionType: 'COMPLETE_REFERRAL_FEEDBACK',
          entityTable: 'referrals',
          entityId: referralId,
          summary:
            closedByRole === 'receiving'
              ? `${actor.actorName} sent referral feedback for ${String(ref.patient_name)}: ${feedback}`
              : `${actor.actorName} closed referral follow-up for ${String(ref.patient_name)}: ${feedback}`,
        },
        true
      );
    });
  },
};
