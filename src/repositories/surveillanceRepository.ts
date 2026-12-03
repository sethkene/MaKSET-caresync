import { sqliteClient } from '../db/sqliteClient';
import type {
  CaseNotification,
  InvestigationStatus,
  SurveillanceCaseClassification,
  SurveillanceNotification,
} from '../types/caresync';
import { generatePatientUuid } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';

export const surveillanceRepository = {
  async listSurveillanceNotifications(filters?: {
    stateId?: string;
    lgaId?: string;
    facilityId?: string;
    investigationStatus?: InvestigationStatus;
  }): Promise<SurveillanceNotification[]> {
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters?.stateId) {
      clauses.push('state_id = ?');
      params.push(filters.stateId);
    }
    if (filters?.lgaId) {
      clauses.push('lga_id = ?');
      params.push(filters.lgaId);
    }
    if (filters?.facilityId) {
      clauses.push('facility_id = ?');
      params.push(filters.facilityId);
    }
    if (filters?.investigationStatus) {
      clauses.push('investigation_status = ?');
      params.push(filters.investigationStatus);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM surveillance_notifications ${whereSql} ORDER BY reported_at DESC;`,
      params
    );

    const results: SurveillanceNotification[] = [];
    for (const r of rows) {
      const id = String(r.id);
      const historyRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT occurred_at, actor_label, action
         FROM surveillance_case_history
         WHERE surveillance_id = ?
         ORDER BY rowid ASC;`,
        [id]
      );

      results.push({
        id,
        disease: String(r.disease),
        onsetDate: String(r.onset_date),
        reportedAt: String(r.reported_at),
        facilityId: String(r.facility_id),
        lgaId: String(r.lga_id),
        stateId: String(r.state_id),
        patientId: r.patient_id ? String(r.patient_id) : undefined,
        patientLabel: String(r.patient_label),
        ageGroup: String(r.age_group),
        sex: String(r.sex),
        symptoms: JSON.parse(String(r.symptoms_json || '[]')) as string[],
        sampleTaken: String(r.sample_taken),
        labResult: r.lab_result ? String(r.lab_result) : undefined,
        caseClassification: r.case_classification as SurveillanceCaseClassification,
        investigationStatus: r.investigation_status as InvestigationStatus,
        confirmationStatus: r.confirmation_status as SurveillanceNotification['confirmationStatus'],
        isNewAlert: Number(r.is_new_alert) === 1,
        reportedBy: String(r.reported_by),
        notes: String(r.notes ?? ''),
        isSampleData: Number(r.is_sample_data) === 1,
        history: historyRows.map((h) => ({
          time: String(h.occurred_at),
          actor: String(h.actor_label),
          action: String(h.action),
        })),
      });
    }
    return results;
  },

  async updateSurveillanceCase(
    surveillanceId: string,
    updates: {
      caseClassification?: SurveillanceCaseClassification;
      investigationStatus?: InvestigationStatus;
      confirmationStatus?: SurveillanceNotification['confirmationStatus'];
      labResult?: string;
      notes?: string;
      isNewAlert?: boolean;
      historyAction: string;
    },
    actor: { actorId?: string; actorName: string; facilityId?: string; displayTime: string }
  ): Promise<void> {
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const existingRows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM surveillance_notifications WHERE id = ? LIMIT 1;`,
        [surveillanceId]
      );
      if (existingRows.length === 0) {
        throw new Error(`Surveillance case not found: ${surveillanceId}`);
      }
      const current = existingRows[0];
      const nextVersion = Number(current.sync_version ?? 1) + 1;

      await tx.run(
        `UPDATE surveillance_notifications
           SET case_classification = ?,
               investigation_status = ?,
               confirmation_status = ?,
               lab_result = ?,
               notes = ?,
               is_new_alert = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [
          updates.caseClassification ?? String(current.case_classification),
          updates.investigationStatus ?? String(current.investigation_status),
          updates.confirmationStatus ?? String(current.confirmation_status),
          updates.labResult !== undefined ? updates.labResult : current.lab_result,
          updates.notes !== undefined ? updates.notes : String(current.notes ?? ''),
          updates.isNewAlert !== undefined ? (updates.isNewAlert ? 1 : 0) : Number(current.is_new_alert),
          now,
          nextVersion,
          surveillanceId,
        ]
      );

      const historyId = generatePatientUuid();
      await tx.run(
        `INSERT INTO surveillance_case_history (id, surveillance_id, occurred_at, actor_label, action)
         VALUES (?, ?, ?, ?, ?);`,
        [historyId, surveillanceId, actor.displayTime, actor.actorName, updates.historyAction]
      );

      await enqueueOutboxMutation(tx, {
        entityTable: 'surveillance_notifications',
        entityId: surveillanceId,
        operation: 'upsert',
        payload: {
          id: surveillanceId,
          case_classification: updates.caseClassification ?? String(current.case_classification),
          investigation_status: updates.investigationStatus ?? String(current.investigation_status),
          confirmation_status: updates.confirmationStatus ?? String(current.confirmation_status),
          lab_result: updates.labResult !== undefined ? updates.labResult : current.lab_result,
          notes: updates.notes !== undefined ? updates.notes : String(current.notes ?? ''),
          is_new_alert:
            updates.isNewAlert !== undefined ? updates.isNewAlert : Number(current.is_new_alert) === 1,
          history_entry: {
            id: historyId,
            occurred_at: actor.displayTime,
            actor_label: actor.actorName,
            action: updates.historyAction,
          },
          client_updated_at: now,
        },
        baseSyncVersion: Number(current.sync_version ?? 1),
        dependencyTier: 6,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: actor.facilityId || String(current.facility_id),
          actionType: 'UPDATE_SURVEILLANCE_CASE',
          entityTable: 'surveillance_notifications',
          entityId: surveillanceId,
          summary: `${actor.actorName} updated ${String(current.disease)} surveillance case: ${updates.historyAction}`,
        },
        true
      );
    });
  },

  async listCaseNotifications(facilityId?: string): Promise<CaseNotification[]> {
    const rows = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM case_notifications WHERE facility_id = ? ORDER BY created_at DESC;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM case_notifications ORDER BY created_at DESC;`
        );

    return rows.map((r) => ({
      uid: String(r.id),
      patientName: String(r.patient_name),
      patientId: String(r.patient_id),
      facilityId: String(r.facility_id),
      disease: String(r.disease),
      onsetDate: String(r.onset_date),
      symptoms: JSON.parse(String(r.symptoms_json || '[]')) as string[],
      sampleTaken: String(r.sample_taken),
      notes: String(r.notes ?? ''),
      time: String(r.display_time),
      synced: Number(r.synced) === 1,
    }));
  },

  async submitCaseNotification(input: {
    caseId?: string;
    surveillanceId?: string;
    patientId: string;
    patientName: string;
    patientLabel: string;
    ageGroup: string;
    sex: string;
    facilityId: string;
    lgaId: string;
    stateId: string;
    disease: string;
    onsetDate: string;
    symptoms: string[];
    sampleTaken: string;
    notes: string;
    displayTime: string;
    actorId?: string;
    actorName: string;
  }): Promise<{ caseNotification: CaseNotification; surveillanceNotification: SurveillanceNotification }> {
    const caseId = input.caseId || generatePatientUuid();
    const survId = input.surveillanceId || generatePatientUuid();
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO case_notifications (
          id, patient_id, patient_name, facility_id, disease, onset_date,
          symptoms_json, sample_taken, notes, display_time, synced, created_at, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
        [
          caseId,
          input.patientId,
          input.patientName,
          input.facilityId,
          input.disease,
          input.onsetDate,
          JSON.stringify(input.symptoms || []),
          input.sampleTaken,
          input.notes,
          input.displayTime,
          now,
          caseId,
        ]
      );

      await tx.run(
        `INSERT INTO surveillance_notifications (
          id, disease, onset_date, reported_at, facility_id, lga_id, state_id,
          patient_id, patient_label, age_group, sex, symptoms_json, sample_taken,
          case_classification, investigation_status, confirmation_status, is_new_alert,
          reported_by, notes, is_sample_data, client_updated_at, sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Suspected', 'Pending Investigation', 'Pending Lab', 1, ?, ?, 0, ?, 1, ?);`,
        [
          survId,
          input.disease,
          input.onsetDate,
          now,
          input.facilityId,
          input.lgaId,
          input.stateId,
          input.patientId,
          input.patientLabel,
          input.ageGroup,
          input.sex,
          JSON.stringify(input.symptoms || []),
          input.sampleTaken,
          input.actorName,
          input.notes,
          now,
          survId,
        ]
      );

      await tx.run(
        `INSERT INTO surveillance_case_history (id, surveillance_id, occurred_at, actor_label, action)
         VALUES (?, ?, ?, ?, ?);`,
        [
          generatePatientUuid(),
          survId,
          input.displayTime,
          input.actorName,
          `Suspected ${input.disease} reported from facility`,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: caseId,
        entityTable: 'case_notifications',
        entityId: caseId,
        operation: 'upsert',
        payload: {
          id: caseId,
          surveillance_id: survId,
          patient_id: input.patientId,
          patient_name: input.patientName,
          facility_id: input.facilityId,
          lga_id: input.lgaId,
          state_id: input.stateId,
          disease: input.disease,
          onset_date: input.onsetDate,
          symptoms: input.symptoms,
          sample_taken: input.sampleTaken,
          notes: input.notes,
          created_at: now,
        },
        baseSyncVersion: 0,
        dependencyTier: 6,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.actorId,
          actorName: input.actorName,
          facilityId: input.facilityId,
          actionType: 'REPORT_NOTIFIABLE_DISEASE',
          entityTable: 'surveillance_notifications',
          entityId: survId,
          summary: `${input.actorName} submitted IDSR notification for ${input.disease} (${input.patientName})`,
        },
        true
      );
    });

    return {
      caseNotification: {
        uid: caseId,
        patientName: input.patientName,
        patientId: input.patientId,
        facilityId: input.facilityId,
        disease: input.disease,
        onsetDate: input.onsetDate,
        symptoms: input.symptoms,
        sampleTaken: input.sampleTaken,
        notes: input.notes,
        time: input.displayTime,
        synced: false,
      },
      surveillanceNotification: {
        id: survId,
        disease: input.disease,
        onsetDate: input.onsetDate,
        reportedAt: now,
        facilityId: input.facilityId,
        lgaId: input.lgaId,
        stateId: input.stateId,
        patientId: input.patientId,
        patientLabel: input.patientLabel,
        ageGroup: input.ageGroup,
        sex: input.sex,
        symptoms: input.symptoms,
        sampleTaken: input.sampleTaken,
        caseClassification: 'Suspected',
        investigationStatus: 'Pending Investigation',
        confirmationStatus: 'Pending Lab',
        isNewAlert: true,
        reportedBy: input.actorName,
        notes: input.notes,
        isSampleData: false,
        history: [
          {
            time: input.displayTime,
            actor: input.actorName,
            action: `Suspected ${input.disease} reported from facility`,
          },
        ],
      },
    };
  },
};
