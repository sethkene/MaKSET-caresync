import { ALL_VACCINES, IMMUNIZATION_SCHEDULE } from '../data/initialData';
import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import type { Encounter, Patient } from '../types/caresync';
import { generatePatientUuid } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';
import { insertPatientTx } from './patientRepository';

export interface EncounterAmendment {
  id: string;
  encounterId: string;
  amendedById: string | null;
  amendedByName: string;
  fieldName: string;
  previousValue: unknown;
  newValue: unknown;
  amendmentReason: string;
  createdAt: string;
}

function mapEncounterRow(row: Record<string, unknown>): Encounter {
  const extraRaw = String(row.clinical_details_json || '{}');
  const labsRaw = String(row.labs_json || '[]');
  const resultsRaw = String(row.results_json || '[]');
  const rxRaw = String(row.rx_json || '[]');
  const newbornRxRaw = String(row.newborn_rx_json || '[]');

  return {
    uid: String(row.id),
    patientId: String(row.patient_id),
    facilityId: String(row.facility_id),
    type: row.encounter_type as Encounter['type'],
    time: String(row.display_time),
    occurredAt: row.occurred_at ? String(row.occurred_at) : undefined,
    recordedBy: String(row.recorded_by_name),
    complaint: String(row.complaint ?? ''),
    labs: JSON.parse(labsRaw) as string[],
    results: JSON.parse(resultsRaw) as string[],
    diagnosis: String(row.diagnosis ?? ''),
    diagnosisMethod: String(row.diagnosis_method ?? 'Confirmed by laboratory'),
    rx: JSON.parse(rxRaw) as string[],
    newbornRx: JSON.parse(newbornRxRaw) as string[],
    rxStatus: String(row.rx_status_summary ?? ''),
    outcome: String(row.outcome ?? ''),
    notes: String(row.notes ?? ''),
    synced: Number(row.synced) === 1,
    status: row.workflow_status === 'open' ? 'open' : '',
    stage: (Number(row.stage) === 1 ? 1 : 2) as 1 | 2,
    bypassReason: row.bypass_reason ? String(row.bypass_reason) : undefined,
    extra: JSON.parse(extraRaw) as Record<string, string>,
  };
}

function findVaccineAgeStage(vaccineName: string): string | null {
  for (const [stage, vaccines] of IMMUNIZATION_SCHEDULE) {
    if (vaccines.includes(vaccineName)) {
      return stage;
    }
  }
  return null;
}

export const encounterRepository = {
  /**
   * Lists all non-deleted encounters across all patients and facilities.
   */
  async listAll(): Promise<Encounter[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM encounters
       WHERE deleted_at IS NULL
       ORDER BY occurred_at ASC;`
    );
    return rows.map(mapEncounterRow);
  },

  /**
   * Returns a patient's complete longitudinal clinical history across ALL MaKSET facilities.
   */
  async listByPatient(patientId: string): Promise<Encounter[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM encounters
       WHERE patient_id = ? AND deleted_at IS NULL
       ORDER BY occurred_at ASC;`,
      [patientId]
    );
    return rows.map(mapEncounterRow);
  },

  async findById(encounterId: string): Promise<Encounter | null> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM encounters WHERE (id = ? OR legacy_uid = ?) AND deleted_at IS NULL LIMIT 1;`,
      [encounterId, encounterId]
    );
    return rows.length > 0 ? mapEncounterRow(rows[0]) : null;
  },

  async markAllSynced(): Promise<void> {
    await sqliteClient.run(
      `UPDATE encounters SET synced = 1 WHERE synced = 0 AND deleted_at IS NULL;`
    );
  },

  async saveEncounter(
    encounter: Encounter,
    options: {
      facilityId: string;
      actorId?: string;
      actorName: string;
      motherForNewborn?: Patient;
      newbornIds?: {
        id: string;
        shortId: string;
        shortIdStatus?: 'local-provisional' | 'confirmed';
        pin?: string;
      };
      birthImmunizationEncounter?: Encounter;
    }
  ): Promise<{ encounter: Encounter; createdNewborn?: Patient }> {
    const now = new Date().toISOString();
    const todayDate = now.slice(0, 10);
    const deviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();
    const workflowStatus = encounter.status === 'open' ? 'open' : 'completed';

    return sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<{ workflow_status: string; sync_version: number }>(
        `SELECT workflow_status, sync_version FROM encounters WHERE id = ? LIMIT 1;`,
        [encounter.uid]
      );

      if (existing.length > 0 && existing[0].workflow_status === 'completed') {
        throw new Error(
          'Completed clinical encounters cannot be overwritten directly. Use encounterRepository.amendCompletedEncounter().'
        );
      }

      const nextVersion = existing.length > 0 ? Number(existing[0].sync_version) + 1 : 1;

      await tx.run(
        `INSERT INTO encounters (
          id, patient_id, facility_id, encounter_type, occurred_at, display_time,
          recorded_by_id, recorded_by_name, complaint, labs_json, results_json,
          diagnosis, diagnosis_method, rx_json, newborn_rx_json, rx_status_summary,
          outcome, notes, workflow_status, stage, bypass_reason, clinical_details_json,
          synced, client_updated_at, sync_version, origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          complaint = excluded.complaint,
          labs_json = excluded.labs_json,
          results_json = excluded.results_json,
          diagnosis = excluded.diagnosis,
          diagnosis_method = excluded.diagnosis_method,
          rx_json = excluded.rx_json,
          newborn_rx_json = excluded.newborn_rx_json,
          rx_status_summary = excluded.rx_status_summary,
          outcome = excluded.outcome,
          notes = excluded.notes,
          workflow_status = excluded.workflow_status,
          stage = excluded.stage,
          bypass_reason = excluded.bypass_reason,
          clinical_details_json = excluded.clinical_details_json,
          synced = 0,
          client_updated_at = excluded.client_updated_at,
          sync_version = excluded.sync_version;`,
        [
          encounter.uid,
          encounter.patientId,
          options.facilityId,
          encounter.type,
          now,
          encounter.time,
          options.actorId || null,
          encounter.recordedBy || options.actorName,
          encounter.complaint || '',
          JSON.stringify(encounter.labs || []),
          JSON.stringify(encounter.results || []),
          encounter.diagnosis || '',
          encounter.diagnosisMethod || 'Clinical diagnosis',
          JSON.stringify(encounter.rx || []),
          JSON.stringify(encounter.newbornRx || []),
          encounter.rxStatus || '',
          encounter.outcome || '',
          encounter.notes || '',
          workflowStatus,
          encounter.stage ?? 2,
          encounter.bypassReason || null,
          JSON.stringify(encounter.extra || {}),
          0,
          now,
          nextVersion,
          deviceId,
          encounter.uid,
        ]
      );

      // Sync normalized immunization rows if applicable
      if (encounter.type === 'Immunization' && encounter.extra) {
        const visitDate = encounter.extra['__visitDateIso'] || todayDate;
        for (const vaccine of ALL_VACCINES) {
          const val = encounter.extra[vaccine];
          if (val === 'Received' || val === 'Not received') {
            await tx.run(
              `INSERT INTO encounter_immunizations (
                id, encounter_id, patient_id, facility_id, vaccine_name, age_stage, status, administered_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(encounter_id, vaccine_name) DO UPDATE SET
                status = excluded.status,
                administered_at = excluded.administered_at;`,
              [
                generatePatientUuid(),
                encounter.uid,
                encounter.patientId,
                options.facilityId,
                vaccine,
                findVaccineAgeStage(vaccine),
                val,
                visitDate,
              ]
            );
          }
        }
      }

      // Auto-create linked newborn patient record on completed live birth
      let createdNewborn: Patient | undefined;
      if (
        workflowStatus === 'completed' &&
        encounter.type === 'Labour/Delivery' &&
        encounter.extra?.['Newborn outcome'] === 'Live birth' &&
        options.motherForNewborn
      ) {
        const mother = options.motherForNewborn;
        createdNewborn = await insertPatientTx(
          tx,
          {
            id: options.newbornIds?.id,
            shortId: options.newbornIds?.shortId,
            shortIdStatus: options.newbornIds?.shortIdStatus,
            pin: options.newbornIds?.pin,
            originFacilityId: options.facilityId,
            linkedMotherId: mother.id,
            name: `Baby of ${mother.name}`,
            sex: encounter.extra?.['Newborn sex'] || 'Unknown',
            dob: todayDate,
            age: '0 days',
            allergies: '',
            bloodGroup: 'Newborn',
            ward: mother.ward,
            address: mother.address,
            actorId: options.actorId,
            actorName: options.actorName,
          },
          true
        );

        // If birth vaccines (BCG, OPV0, Hep B0) were given during delivery, persist initial Immunization encounter
        if (options.birthImmunizationEncounter && createdNewborn) {
          const birthImm = {
            ...options.birthImmunizationEncounter,
            patientId: createdNewborn.id,
            facilityId: options.facilityId,
          };
          const visitDate = birthImm.extra?.['__visitDateIso'] || todayDate;

          await tx.run(
            `INSERT INTO encounters (
              id, patient_id, facility_id, encounter_type, occurred_at, display_time,
              recorded_by_id, recorded_by_name, complaint, labs_json, results_json,
              diagnosis, diagnosis_method, rx_json, newborn_rx_json, rx_status_summary,
              outcome, notes, workflow_status, stage, bypass_reason, clinical_details_json,
              synced, client_updated_at, sync_version, origin_device_id, idempotency_key
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO NOTHING;`,
            [
              birthImm.uid,
              birthImm.patientId,
              options.facilityId,
              'Immunization',
              now,
              birthImm.time,
              options.actorId || null,
              birthImm.recordedBy || options.actorName,
              birthImm.complaint || '',
              '[]',
              '[]',
              '',
              'Clinical diagnosis',
              '[]',
              '[]',
              '',
              birthImm.outcome || 'Completed',
              birthImm.notes || '',
              'completed',
              2,
              null,
              JSON.stringify(birthImm.extra || {}),
              0,
              now,
              1,
              deviceId,
              birthImm.uid,
            ]
          );

          if (birthImm.extra) {
            for (const vaccine of ALL_VACCINES) {
              const val = birthImm.extra[vaccine];
              if (val === 'Received' || val === 'Not received') {
                await tx.run(
                  `INSERT INTO encounter_immunizations (
                    id, encounter_id, patient_id, facility_id, vaccine_name, age_stage, status, administered_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                  ON CONFLICT(encounter_id, vaccine_name) DO UPDATE SET
                    status = excluded.status,
                    administered_at = excluded.administered_at;`,
                  [
                    generatePatientUuid(),
                    birthImm.uid,
                    birthImm.patientId,
                    options.facilityId,
                    vaccine,
                    findVaccineAgeStage(vaccine),
                    val,
                    visitDate,
                  ]
                );
              }
            }
          }

          await enqueueOutboxMutation(tx, {
            entityTable: 'encounters',
            entityId: birthImm.uid,
            operation: 'upsert',
            payload: {
              id: birthImm.uid,
              patient_id: birthImm.patientId,
              facility_id: options.facilityId,
              encounter_type: 'Immunization',
              occurred_at: now,
              recorded_by_id: options.actorId || null,
              recorded_by_name: birthImm.recordedBy || options.actorName,
              complaint: birthImm.complaint,
              diagnosis: '',
              diagnosis_method: 'Clinical diagnosis',
              rx_status_summary: '',
              outcome: birthImm.outcome || 'Completed',
              notes: birthImm.notes || '',
              workflow_status: 'completed',
              stage: 2,
              bypass_reason: null,
              clinical_details: birthImm.extra || {},
              client_updated_at: now,
            },
            baseSyncVersion: 0,
            dependencyTier: 3,
          });
        }
      }

      await enqueueOutboxMutation(tx, {
        entityTable: 'encounters',
        entityId: encounter.uid,
        operation: 'upsert',
        payload: {
          id: encounter.uid,
          patient_id: encounter.patientId,
          facility_id: options.facilityId,
          encounter_type: encounter.type,
          occurred_at: now,
          recorded_by_id: options.actorId || null,
          recorded_by_name: encounter.recordedBy || options.actorName,
          complaint: encounter.complaint,
          diagnosis: encounter.diagnosis,
          diagnosis_method: encounter.diagnosisMethod,
          rx_status_summary: encounter.rxStatus,
          outcome: encounter.outcome,
          notes: encounter.notes,
          workflow_status: workflowStatus,
          stage: encounter.stage ?? 2,
          bypass_reason: encounter.bypassReason || null,
          clinical_details: encounter.extra || {},
          client_updated_at: now,
        },
        baseSyncVersion: existing.length > 0 ? Number(existing[0].sync_version) : 0,
        dependencyTier: 3,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: options.actorId,
          actorName: options.actorName,
          facilityId: options.facilityId,
          actionType: workflowStatus === 'open' ? 'SAVE_OPEN_ENCOUNTER' : 'COMPLETE_ENCOUNTER',
          entityTable: 'encounters',
          entityId: encounter.uid,
          summary: `${options.actorName} saved ${encounter.type} encounter for patient ${encounter.patientId}`,
        },
        true
      );

      return {
        encounter: { ...encounter, facilityId: options.facilityId, occurredAt: now, synced: false },
        createdNewborn,
      };
    });
  },

  async amendCompletedEncounter(input: {
    encounterId: string;
    amendedById?: string;
    amendedByName: string;
    facilityId: string;
    fieldName: string;
    previousValue: unknown;
    newValue: unknown;
    amendmentReason: string;
  }): Promise<EncounterAmendment> {
    if (!input.amendmentReason.trim()) {
      throw new Error('Amendment reason is required to modify a completed clinical record.');
    }

    const id = generatePatientUuid();
    const createdAt = new Date().toISOString();
    const deviceId = await platformKeyProvider.getOrCreateDeviceFingerprint();

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO encounter_amendments (
          id, encounter_id, amended_by_id, amended_by_name, field_name,
          previous_value_json, new_value_json, amendment_reason, created_at,
          origin_device_id, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          id,
          input.encounterId,
          input.amendedById || null,
          input.amendedByName,
          input.fieldName,
          JSON.stringify(input.previousValue ?? null),
          JSON.stringify(input.newValue ?? null),
          input.amendmentReason.trim(),
          createdAt,
          deviceId,
          id,
        ]
      );

      await enqueueOutboxMutation(tx, {
        idempotencyKey: id,
        entityTable: 'encounter_amendments',
        entityId: id,
        operation: 'amend',
        payload: {
          id,
          encounter_id: input.encounterId,
          amended_by_id: input.amendedById || null,
          amended_by_name: input.amendedByName,
          field_name: input.fieldName,
          previous_value: input.previousValue ?? null,
          new_value: input.newValue ?? null,
          amendment_reason: input.amendmentReason.trim(),
          created_at: createdAt,
          origin_device_id: deviceId,
        },
        dependencyTier: 3,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.amendedById,
          actorName: input.amendedByName,
          facilityId: input.facilityId,
          actionType: 'AMEND_CLINICAL_ENCOUNTER',
          entityTable: 'encounters',
          entityId: input.encounterId,
          summary: `${input.amendedByName} amended ${input.fieldName} on encounter ${input.encounterId}: ${input.amendmentReason}`,
        },
        true
      );
    });

    return {
      id,
      encounterId: input.encounterId,
      amendedById: input.amendedById || null,
      amendedByName: input.amendedByName,
      fieldName: input.fieldName,
      previousValue: input.previousValue,
      newValue: input.newValue,
      amendmentReason: input.amendmentReason.trim(),
      createdAt,
    };
  },

  async listAmendments(encounterId: string): Promise<EncounterAmendment[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM encounter_amendments WHERE encounter_id = ? ORDER BY created_at ASC;`,
      [encounterId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      encounterId: String(r.encounter_id),
      amendedById: r.amended_by_id ? String(r.amended_by_id) : null,
      amendedByName: String(r.amended_by_name),
      fieldName: String(r.field_name),
      previousValue: JSON.parse(String(r.previous_value_json || 'null')),
      newValue: JSON.parse(String(r.new_value_json || 'null')),
      amendmentReason: String(r.amendment_reason),
      createdAt: String(r.created_at),
    }));
  },
};
