import { sqliteClient, type SqliteDbExecutor } from '../db/sqliteClient';
import type {
  DiagnosticAttachment,
  LabTask,
  MedicationOrder,
  NotificationItem,
  PharmacyTask,
} from '../types/caresync';
import { mergeEncounterAttachments } from '../utils/diagnosticAttachments';
import { generatePatientUuid } from '../utils/patientIdentity';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';

export async function createNotificationTx(
  tx: SqliteDbExecutor,
  input: {
    facilityId?: string;
    kind: NotificationItem['kind'];
    patientId: string;
    patientName: string;
    encounterId?: string;
    referralId?: string;
    message: string;
    displayTime: string;
    enqueueSync?: boolean;
  }
): Promise<NotificationItem> {
  const uid = generatePatientUuid();
  const createdAt = new Date().toISOString();

  await tx.run(
    `INSERT INTO notifications (
      id, facility_id, kind, patient_id, patient_name, encounter_id, referral_id,
      message, is_read, display_time, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?);`,
    [
      uid,
      input.facilityId || null,
      input.kind,
      input.patientId,
      input.patientName,
      input.encounterId || null,
      input.referralId || null,
      input.message,
      input.displayTime,
      createdAt,
    ]
  );

  if (input.enqueueSync !== false && input.facilityId) {
    await enqueueOutboxMutation(tx, {
      idempotencyKey: uid,
      entityTable: 'notifications',
      entityId: uid,
      operation: 'upsert',
      payload: {
        id: uid,
        facility_id: input.facilityId,
      },
      dependencyTier: 5,
    });
  }

  return {
    uid,
    kind: input.kind,
    patientId: input.patientId,
    patientName: input.patientName,
    encounterUid: input.encounterId,
    text: input.message,
    read: false,
    time: input.displayTime,
  };
}

export const queueRepository = {
  async listPendingLabOrders(facilityId?: string): Promise<LabTask[]> {
    const orders = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM lab_orders
           WHERE facility_id = ? AND status = 'Pending'
           ORDER BY ordered_at DESC;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM lab_orders
           WHERE status = 'Pending'
           ORDER BY ordered_at DESC;`
        );

    const results: LabTask[] = [];
    for (const order of orders) {
      const orderId = String(order.id);
      const items = await sqliteClient.query<{ test_name: string }>(
        `SELECT test_name FROM lab_order_items WHERE lab_order_id = ? ORDER BY rowid ASC;`,
        [orderId]
      );
      results.push({
        uid: orderId,
        patientId: String(order.patient_id),
        patientName: String(order.patient_name),
        tests: String(order.tests_summary),
        items: items.map((i) => String(i.test_name)),
        encounterUid: order.encounter_id ? String(order.encounter_id) : undefined,
        createdAt: String(order.display_created_at),
      });
    }
    return results;
  },

  async createLabOrder(input: {
    id?: string;
    encounterId?: string;
    patientId: string;
    patientName: string;
    facilityId: string;
    items: string[];
    displayCreatedAt: string;
    actorId?: string;
    actorName: string;
  }): Promise<LabTask> {
    const orderId = input.id || generatePatientUuid();
    const now = new Date().toISOString();
    const testsSummary = input.items.join(', ');

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO lab_orders (
          id, encounter_id, patient_id, patient_name, facility_id, tests_summary,
          status, ordered_at, display_created_at, client_updated_at, sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, 1, ?);`,
        [
          orderId,
          input.encounterId || null,
          input.patientId,
          input.patientName,
          input.facilityId,
          testsSummary,
          now,
          input.displayCreatedAt,
          now,
          orderId,
        ]
      );

      for (const testName of input.items) {
        await tx.run(
          `INSERT INTO lab_order_items (id, lab_order_id, test_name) VALUES (?, ?, ?);`,
          [generatePatientUuid(), orderId, testName]
        );
      }

      await enqueueOutboxMutation(tx, {
        idempotencyKey: orderId,
        entityTable: 'lab_orders',
        entityId: orderId,
        operation: 'upsert',
        payload: {
          id: orderId,
          encounter_id: input.encounterId || null,
          patient_id: input.patientId,
          patient_name: input.patientName,
          facility_id: input.facilityId,
          tests_summary: testsSummary,
          items: input.items,
          status: 'Pending',
          ordered_at: now,
          client_updated_at: now,
        },
        baseSyncVersion: 0,
        dependencyTier: 4,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.actorId,
          actorName: input.actorName,
          facilityId: input.facilityId,
          actionType: 'CREATE_LAB_ORDER',
          entityTable: 'lab_orders',
          entityId: orderId,
          summary: `${input.actorName} ordered lab tests (${testsSummary}) for ${input.patientName}`,
        },
        true
      );
    });

    return {
      uid: orderId,
      patientId: input.patientId,
      patientName: input.patientName,
      tests: testsSummary,
      items: [...input.items],
      encounterUid: input.encounterId,
      createdAt: input.displayCreatedAt,
    };
  },

  async completeLabOrder(
    orderId: string,
    results: { testName: string; resultStatus: string; resultValue?: string }[],
    actor: { actorId?: string; actorName: string; displayTime: string },
    attachments: DiagnosticAttachment[] = []
  ): Promise<void> {
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const orderRows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM lab_orders WHERE id = ? LIMIT 1;`,
        [orderId]
      );
      if (orderRows.length === 0) {
        throw new Error(`Lab order not found: ${orderId}`);
      }
      const order = orderRows[0];
      const facilityId = String(order.facility_id);
      const patientId = String(order.patient_id);
      const patientName = String(order.patient_name);
      const encounterId = order.encounter_id ? String(order.encounter_id) : undefined;

      for (const item of results) {
        await tx.run(
          `UPDATE lab_order_items
             SET result_status = ?, result_value = ?, recorded_at = ?
           WHERE lab_order_id = ? AND test_name = ?;`,
          [item.resultStatus, item.resultValue || item.resultStatus, now, orderId, item.testName]
        );
      }

      const nextVersion = Number(order.sync_version ?? 1) + 1;
      await tx.run(
        `UPDATE lab_orders
           SET status = 'Completed',
               completed_at = ?,
               completed_by_id = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [now, actor.actorId || null, now, nextVersion, orderId]
      );

      const summaryLines = results.map((r) =>
        r.resultValue && r.resultValue !== r.resultStatus
          ? `${r.testName}: ${r.resultStatus} (${r.resultValue})`
          : `${r.testName}: ${r.resultStatus}`
      );

      if (encounterId) {
        const encRows = await tx.query<{
          results_json: string;
          clinical_details_json: string;
          sync_version: number;
        }>(
          `SELECT results_json, clinical_details_json, sync_version FROM encounters WHERE id = ? LIMIT 1;`,
          [encounterId]
        );
        if (encRows.length > 0) {
          const existingResults = JSON.parse(String(encRows[0].results_json || '[]')) as string[];
          const mergedResults = [...existingResults, ...summaryLines];
          const existingExtra = JSON.parse(
            String(encRows[0].clinical_details_json || '{}')
          ) as Record<string, string>;
          const mergedExtra =
            attachments.length > 0
              ? mergeEncounterAttachments(existingExtra, attachments)
              : existingExtra;
          await tx.run(
            `UPDATE encounters
               SET results_json = ?,
                   clinical_details_json = ?,
                   synced = 0,
                   client_updated_at = ?,
                   sync_version = ?
             WHERE id = ?;`,
            [
              JSON.stringify(mergedResults),
              JSON.stringify(mergedExtra),
              now,
              Number(encRows[0].sync_version ?? 1) + 1,
              encounterId,
            ]
          );
        }
      }

      await createNotificationTx(tx, {
        facilityId,
        kind: 'lab',
        patientId,
        patientName,
        encounterId,
        message: `Lab results ready for ${patientName}: ${summaryLines.join('; ')}`,
        displayTime: actor.displayTime,
      });

      await enqueueOutboxMutation(tx, {
        entityTable: 'lab_orders',
        entityId: orderId,
        operation: 'status_transition',
        payload: {
          id: orderId,
          status: 'Completed',
          completed_at: now,
          completed_by_id: actor.actorId || null,
          results,
          client_updated_at: now,
        },
        baseSyncVersion: Number(order.sync_version ?? 1),
        dependencyTier: 4,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId,
          actionType: 'COMPLETE_LAB_ORDER',
          entityTable: 'lab_orders',
          entityId: orderId,
          summary: `${actor.actorName} recorded lab results for ${patientName}: ${summaryLines.join('; ')}`,
        },
        true
      );
    });
  },

  async listPendingPharmacyOrders(facilityId?: string): Promise<PharmacyTask[]> {
    const orders = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM pharmacy_orders
           WHERE facility_id = ? AND status = 'Pending'
           ORDER BY ordered_at DESC;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM pharmacy_orders
           WHERE status = 'Pending'
           ORDER BY ordered_at DESC;`
        );

    const results: PharmacyTask[] = [];
    for (const order of orders) {
      const orderId = String(order.id);
      const itemRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM encounter_medication_orders WHERE pharmacy_order_id = ? ORDER BY rowid ASC;`,
        [orderId]
      );
      const medicationOrders: MedicationOrder[] = itemRows.map((r) => ({
        id: String(r.id),
        source: (r.source === 'manual' ? 'manual' : 'catalogue') as MedicationOrder['source'],
        recipient: (r.recipient as MedicationOrder['recipient']) || 'patient',
        drugName: String(r.drug_name),
        strength: r.strength ? String(r.strength) : undefined,
        dose: r.dose ? String(r.dose) : undefined,
        route: r.route ? String(r.route) : undefined,
        frequency: r.frequency ? String(r.frequency) : undefined,
        duration: r.duration ? String(r.duration) : undefined,
        quantity: r.quantity ? String(r.quantity) : undefined,
        instructions: r.instructions ? String(r.instructions) : undefined,
        displayLabel: String(r.display_label),
      }));

      results.push({
        uid: orderId,
        patientId: String(order.patient_id),
        patientName: String(order.patient_name),
        meds: String(order.meds_summary),
        items: medicationOrders.map((m) => m.displayLabel),
        medicationOrders,
        encounterUid: order.encounter_id ? String(order.encounter_id) : undefined,
        createdAt: String(order.display_created_at),
      });
    }
    return results;
  },

  async createPharmacyOrder(input: {
    id?: string;
    encounterId?: string;
    patientId: string;
    patientName: string;
    facilityId: string;
    targetRecipient?: 'patient' | 'mother' | 'newborn';
    medicationOrders: MedicationOrder[];
    displayCreatedAt: string;
    actorId?: string;
    actorName: string;
  }): Promise<PharmacyTask> {
    const orderId = input.id || generatePatientUuid();
    const now = new Date().toISOString();
    const medsSummary = input.medicationOrders.map((m) => m.displayLabel).join(', ');
    const targetRecipient = input.targetRecipient || 'patient';

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO pharmacy_orders (
          id, encounter_id, patient_id, patient_name, facility_id, target_recipient,
          meds_summary, status, ordered_at, display_created_at, client_updated_at,
          sync_version, idempotency_key
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?, 1, ?);`,
        [
          orderId,
          input.encounterId || null,
          input.patientId,
          input.patientName,
          input.facilityId,
          targetRecipient,
          medsSummary,
          now,
          input.displayCreatedAt,
          now,
          orderId,
        ]
      );

      for (const med of input.medicationOrders) {
        await tx.run(
          `INSERT INTO encounter_medication_orders (
            id, pharmacy_order_id, encounter_id, source, recipient, drug_name,
            strength, dose, route, frequency, duration, quantity, instructions, display_label
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
          [
            med.id || generatePatientUuid(),
            orderId,
            input.encounterId || null,
            med.source,
            med.recipient || targetRecipient,
            med.drugName,
            med.strength || null,
            med.dose || null,
            med.route || null,
            med.frequency || null,
            med.duration || null,
            med.quantity || null,
            med.instructions || null,
            med.displayLabel,
          ]
        );
      }

      await enqueueOutboxMutation(tx, {
        idempotencyKey: orderId,
        entityTable: 'pharmacy_orders',
        entityId: orderId,
        operation: 'upsert',
        payload: {
          id: orderId,
          encounter_id: input.encounterId || null,
          patient_id: input.patientId,
          patient_name: input.patientName,
          facility_id: input.facilityId,
          target_recipient: targetRecipient,
          meds_summary: medsSummary,
          items: input.medicationOrders,
          status: 'Pending',
          ordered_at: now,
          client_updated_at: now,
        },
        baseSyncVersion: 0,
        dependencyTier: 4,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: input.actorId,
          actorName: input.actorName,
          facilityId: input.facilityId,
          actionType: 'CREATE_PHARMACY_ORDER',
          entityTable: 'pharmacy_orders',
          entityId: orderId,
          summary: `${input.actorName} prescribed ${medsSummary} for ${input.patientName}`,
        },
        true
      );
    });

    return {
      uid: orderId,
      patientId: input.patientId,
      patientName: input.patientName,
      meds: medsSummary,
      items: input.medicationOrders.map((m) => m.displayLabel),
      medicationOrders: input.medicationOrders,
      encounterUid: input.encounterId,
      createdAt: input.displayCreatedAt,
    };
  },

  async completePharmacyOrder(
    orderId: string,
    dispensingStatuses: {
      medicationOrderId?: string;
      displayLabel: string;
      status: 'Fully dispensed' | 'Partially dispensed' | 'Not available';
    }[],
    actor: { actorId?: string; actorName: string; displayTime: string }
  ): Promise<void> {
    const now = new Date().toISOString();

    await sqliteClient.withTransaction(async (tx) => {
      const orderRows = await tx.query<Record<string, unknown>>(
        `SELECT * FROM pharmacy_orders WHERE id = ? LIMIT 1;`,
        [orderId]
      );
      if (orderRows.length === 0) {
        throw new Error(`Pharmacy order not found: ${orderId}`);
      }
      const order = orderRows[0];
      const facilityId = String(order.facility_id);
      const patientId = String(order.patient_id);
      const patientName = String(order.patient_name);
      const encounterId = order.encounter_id ? String(order.encounter_id) : undefined;

      for (const item of dispensingStatuses) {
        if (item.medicationOrderId) {
          await tx.run(
            `UPDATE encounter_medication_orders SET dispensing_status = ? WHERE id = ?;`,
            [item.status, item.medicationOrderId]
          );
        } else {
          await tx.run(
            `UPDATE encounter_medication_orders
               SET dispensing_status = ?
             WHERE pharmacy_order_id = ? AND display_label = ?;`,
            [item.status, orderId, item.displayLabel]
          );
        }
      }

      const nextVersion = Number(order.sync_version ?? 1) + 1;
      await tx.run(
        `UPDATE pharmacy_orders
           SET status = 'Completed',
               dispensed_at = ?,
               dispensed_by_id = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [now, actor.actorId || null, now, nextVersion, orderId]
      );

      const rxSummary = dispensingStatuses
        .map((s) => `${s.displayLabel}: ${s.status}`)
        .join('; ');

      if (encounterId) {
        const encRows = await tx.query<{ rx_status_summary: string; sync_version: number }>(
          `SELECT rx_status_summary, sync_version FROM encounters WHERE id = ? LIMIT 1;`,
          [encounterId]
        );
        if (encRows.length > 0) {
          const prev = String(encRows[0].rx_status_summary || '').trim();
          const merged = prev ? `${prev}; ${rxSummary}` : rxSummary;
          await tx.run(
            `UPDATE encounters
               SET rx_status_summary = ?, synced = 0, client_updated_at = ?, sync_version = ?
             WHERE id = ?;`,
            [merged, now, Number(encRows[0].sync_version ?? 1) + 1, encounterId]
          );
        }
      }

      await createNotificationTx(tx, {
        facilityId,
        kind: 'ph',
        patientId,
        patientName,
        encounterId,
        message: `Pharmacy update for ${patientName}: ${rxSummary}`,
        displayTime: actor.displayTime,
      });

      await enqueueOutboxMutation(tx, {
        entityTable: 'pharmacy_orders',
        entityId: orderId,
        operation: 'status_transition',
        payload: {
          id: orderId,
          status: 'Completed',
          dispensed_at: now,
          dispensed_by_id: actor.actorId || null,
          dispensing_statuses: dispensingStatuses,
          client_updated_at: now,
        },
        baseSyncVersion: Number(order.sync_version ?? 1),
        dependencyTier: 4,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId,
          actionType: 'COMPLETE_PHARMACY_ORDER',
          entityTable: 'pharmacy_orders',
          entityId: orderId,
          summary: `${actor.actorName} updated dispensing for ${patientName}: ${rxSummary}`,
        },
        true
      );
    });
  },

  async listNotifications(facilityId?: string): Promise<NotificationItem[]> {
    const rows = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM notifications WHERE facility_id = ? OR facility_id IS NULL ORDER BY created_at DESC;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM notifications ORDER BY created_at DESC;`
        );

    return rows.map((r) => ({
      uid: String(r.id),
      kind: r.kind as NotificationItem['kind'],
      patientId: String(r.patient_id),
      patientName: String(r.patient_name),
      encounterUid: r.encounter_id ? String(r.encounter_id) : undefined,
      text: String(r.message),
      read: Number(r.is_read) === 1,
      time: String(r.display_time),
    }));
  },

  async markNotificationRead(
    id: string,
    options?: { enqueueSync?: boolean }
  ): Promise<void> {
    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(`UPDATE notifications SET is_read = 1 WHERE id = ?;`, [id]);

      if (options?.enqueueSync !== false) {
        const rows = await tx.query<{ facility_id: string | null }>(
          `SELECT facility_id FROM notifications WHERE id = ? LIMIT 1;`,
          [id]
        );
        if (rows.length > 0 && rows[0].facility_id) {
          await enqueueOutboxMutation(tx, {
            entityTable: 'notifications',
            entityId: id,
            operation: 'status_transition',
            payload: {
              id,
              is_read: true,
            },
            dependencyTier: 5,
          });
        }
      }
    });
  },
};
