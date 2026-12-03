import { platformKeyProvider } from '../db/platformKeyProvider';
import { sqliteClient } from '../db/sqliteClient';
import type {
  AccessPermissions,
  AdminAccount,
  AdminRole,
  ClinicalRole,
  StaffMember,
  StaffStatus,
} from '../types/caresync';
import { insertAuditLogTx } from './auditRepository';
import { enqueueOutboxMutation } from './outboxRepository';

const ADMIN_ROLES: AdminRole[] = [
  'supreme_admin',
  'ncdc_admin',
  'fmoh_admin',
  'state_admin',
  'lga_admin',
  'facility_admin',
];

export interface CachedUserAccount {
  id: string;
  staffCode: string;
  username: string;
  fullName: string;
  contactEmail: string | null;
  role: ClinicalRole | AdminRole;
  status: StaffStatus;
  assignedStateId: string | null;
  assignedLgaId: string | null;
  assignedFacilityId: string | null;
  facilityName: string;
  permissions: AccessPermissions;
  hasOfflineVerifier: boolean;
  createdAt: string;
}

function mapCachedAccount(row: Record<string, unknown>): CachedUserAccount {
  return {
    id: String(row.id),
    staffCode: String(row.staff_code),
    username: String(row.username),
    fullName: String(row.full_name),
    contactEmail: row.contact_email ? String(row.contact_email) : null,
    role: row.role as ClinicalRole | AdminRole,
    status: row.status as StaffStatus,
    assignedStateId: row.assigned_state_id ? String(row.assigned_state_id) : null,
    assignedLgaId: row.assigned_lga_id ? String(row.assigned_lga_id) : null,
    assignedFacilityId: row.assigned_facility_id ? String(row.assigned_facility_id) : null,
    facilityName: String(row.facility_name ?? ''),
    permissions: {
      patients: Number(row.perm_patients) === 1,
      clinicalEncounters: Number(row.perm_clinical_encounters) === 1,
      laboratory: Number(row.perm_laboratory) === 1,
      pharmacy: Number(row.perm_pharmacy) === 1,
      referrals: Number(row.perm_referrals) === 1,
      reportsDashboards: Number(row.perm_reports_dashboards) === 1,
      manageStaff: Number(row.perm_manage_staff) === 1,
    },
    hasOfflineVerifier: Boolean(row.offline_verifier_hash),
    createdAt: String(row.created_at),
  };
}

export function toStaffMemberView(acc: CachedUserAccount): StaffMember {
  return {
    id: acc.id,
    username: acc.username,
    password: '', // Never store or expose plaintext passwords from SQLite
    name: acc.fullName,
    email: acc.contactEmail || '',
    role: (ADMIN_ROLES.includes(acc.role as AdminRole) ? 'oc' : acc.role) as ClinicalRole,
    facilityId: acc.assignedFacilityId || undefined,
    fac: acc.facilityName,
    status: acc.status,
    permissions: acc.permissions,
  };
}

export function toAdminAccountView(acc: CachedUserAccount): AdminAccount {
  return {
    id: acc.id,
    username: acc.username,
    password: '', // Never store or expose plaintext passwords from SQLite
    name: acc.fullName,
    email: acc.contactEmail || '',
    role: acc.role as AdminRole,
    status: acc.status,
    assignedStateId: acc.assignedStateId || undefined,
    assignedLgaId: acc.assignedLgaId || undefined,
    assignedFacilityId: acc.assignedFacilityId || undefined,
    createdAt: acc.createdAt,
  };
}

const DEFAULT_ADMIN_PERMISSIONS: AccessPermissions = {
  patients: false,
  clinicalEncounters: false,
  laboratory: false,
  pharmacy: false,
  referrals: false,
  reportsDashboards: true,
  manageStaff: true,
};

export const authCacheRepository = {
  async listAllAccounts(): Promise<CachedUserAccount[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache WHERE deleted_at IS NULL ORDER BY full_name ASC;`
    );
    return rows.map(mapCachedAccount);
  },

  async listFacilityStaff(facilityId?: string): Promise<StaffMember[]> {
    const rows = facilityId
      ? await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM user_accounts_cache
           WHERE deleted_at IS NULL
             AND role IN ('oc', 'nurse', 'lab', 'pharm', 'asst')
             AND assigned_facility_id = ?
           ORDER BY full_name ASC;`,
          [facilityId]
        )
      : await sqliteClient.query<Record<string, unknown>>(
          `SELECT * FROM user_accounts_cache
           WHERE deleted_at IS NULL
             AND role IN ('oc', 'nurse', 'lab', 'pharm', 'asst')
           ORDER BY full_name ASC;`
        );
    return rows.map((r) => toStaffMemberView(mapCachedAccount(r)));
  },

  async listAdminAccounts(): Promise<AdminAccount[]> {
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache
       WHERE deleted_at IS NULL
         AND role IN ('supreme_admin', 'ncdc_admin', 'fmoh_admin', 'state_admin', 'lga_admin', 'facility_admin')
       ORDER BY full_name ASC;`
    );
    return rows.map((r) => toAdminAccountView(mapCachedAccount(r)));
  },

  /**
   * Stores user profile and salted PBKDF2-SHA256 offline verifier hash only.
   * Plaintext passwords are NEVER persisted to SQLite.
   */
  async upsertAccount(
    input: {
      id: string;
      staffCode?: string;
      username: string;
      fullName: string;
      contactEmail?: string;
      role: ClinicalRole | AdminRole;
      status?: StaffStatus;
      assignedStateId?: string;
      assignedLgaId?: string;
      assignedFacilityId?: string;
      facilityName?: string;
      permissions?: AccessPermissions;
      createdAt?: string;
    },
    rawPasswordOptional?: string,
    actor?: { actorId?: string; actorName: string; enqueueSync?: boolean }
  ): Promise<CachedUserAccount> {
    const now = new Date().toISOString();
    const verifierHash =
      rawPasswordOptional && rawPasswordOptional.trim().length > 0
        ? await platformKeyProvider.deriveVerifierHash(rawPasswordOptional.trim())
        : null;
    const perms = input.permissions || DEFAULT_ADMIN_PERMISSIONS;
    const staffCode = input.staffCode || input.id;
    const createdAt = input.createdAt || now;

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `INSERT INTO user_accounts_cache (
          id, staff_code, username, full_name, contact_email, role, status,
          assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name,
          perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy,
          perm_referrals, perm_reports_dashboards, perm_manage_staff,
          offline_verifier_hash, created_at, client_updated_at, sync_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET
          staff_code = excluded.staff_code,
          username = excluded.username,
          full_name = excluded.full_name,
          contact_email = excluded.contact_email,
          role = excluded.role,
          status = excluded.status,
          assigned_state_id = excluded.assigned_state_id,
          assigned_lga_id = excluded.assigned_lga_id,
          assigned_facility_id = excluded.assigned_facility_id,
          facility_name = excluded.facility_name,
          perm_patients = excluded.perm_patients,
          perm_clinical_encounters = excluded.perm_clinical_encounters,
          perm_laboratory = excluded.perm_laboratory,
          perm_pharmacy = excluded.perm_pharmacy,
          perm_referrals = excluded.perm_referrals,
          perm_reports_dashboards = excluded.perm_reports_dashboards,
          perm_manage_staff = excluded.perm_manage_staff,
          offline_verifier_hash = COALESCE(excluded.offline_verifier_hash, user_accounts_cache.offline_verifier_hash),
          client_updated_at = excluded.client_updated_at,
          sync_version = user_accounts_cache.sync_version + 1;`,
        [
          input.id,
          staffCode,
          input.username,
          input.fullName,
          input.contactEmail || null,
          input.role,
          input.status || 'Active',
          input.assignedStateId || null,
          input.assignedLgaId || null,
          input.assignedFacilityId || null,
          input.facilityName || '',
          perms.patients ? 1 : 0,
          perms.clinicalEncounters ? 1 : 0,
          perms.laboratory ? 1 : 0,
          perms.pharmacy ? 1 : 0,
          perms.referrals ? 1 : 0,
          perms.reportsDashboards ? 1 : 0,
          perms.manageStaff ? 1 : 0,
          verifierHash,
          createdAt,
          now,
        ]
      );

      if (actor?.enqueueSync) {
        await enqueueOutboxMutation(tx, {
          entityTable: 'user_accounts_cache',
          entityId: input.id,
          operation: 'upsert',
          payload: {
            id: input.id,
            staff_code: staffCode,
            username: input.username,
            full_name: input.fullName,
            contact_email: input.contactEmail || null,
            role: input.role,
            status: input.status || 'Active',
            assigned_state_id: input.assignedStateId || null,
            assigned_lga_id: input.assignedLgaId || null,
            assigned_facility_id: input.assignedFacilityId || null,
            permissions: perms,
            client_updated_at: now,
          },
          dependencyTier: 1,
        });

        await insertAuditLogTx(
          tx,
          {
            actorId: actor.actorId,
            actorName: actor.actorName,
            facilityId: input.assignedFacilityId,
            actionType: 'UPSERT_STAFF_ACCOUNT',
            entityTable: 'user_accounts_cache',
            entityId: input.id,
            summary: `${actor.actorName} updated account for ${input.fullName} (${input.role})`,
          },
          true
        );
      }
    });

    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
      [input.id]
    );
    return mapCachedAccount(rows[0]);
  },

  async updateStaffPermissions(
    userId: string,
    permissions: AccessPermissions,
    actor: { actorId?: string; actorName: string }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT * FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
        [userId]
      );
      if (existing.length === 0) {
        throw new Error(`Account not found: ${userId}`);
      }
      const cur = existing[0];
      const nextVersion = Number(cur.sync_version ?? 1) + 1;

      await tx.run(
        `UPDATE user_accounts_cache
           SET perm_patients = ?,
               perm_clinical_encounters = ?,
               perm_laboratory = ?,
               perm_pharmacy = ?,
               perm_referrals = ?,
               perm_reports_dashboards = ?,
               perm_manage_staff = ?,
               client_updated_at = ?,
               sync_version = ?
         WHERE id = ?;`,
        [
          permissions.patients ? 1 : 0,
          permissions.clinicalEncounters ? 1 : 0,
          permissions.laboratory ? 1 : 0,
          permissions.pharmacy ? 1 : 0,
          permissions.referrals ? 1 : 0,
          permissions.reportsDashboards ? 1 : 0,
          permissions.manageStaff ? 1 : 0,
          now,
          nextVersion,
          userId,
        ]
      );

      await enqueueOutboxMutation(tx, {
        entityTable: 'user_accounts_cache',
        entityId: userId,
        operation: 'upsert',
        payload: {
          id: userId,
          permissions,
          client_updated_at: now,
        },
        baseSyncVersion: Number(cur.sync_version ?? 1),
        dependencyTier: 1,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: cur.assigned_facility_id ? String(cur.assigned_facility_id) : undefined,
          actionType: 'UPDATE_STAFF_PERMISSIONS',
          entityTable: 'user_accounts_cache',
          entityId: userId,
          summary: `${actor.actorName} updated permissions for ${String(cur.full_name)}`,
        },
        true
      );
    });
  },

  async setAccountStatus(
    userId: string,
    status: StaffStatus,
    actor: { actorId?: string; actorName: string }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT * FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
        [userId]
      );
      if (existing.length === 0) {
        throw new Error(`Account not found: ${userId}`);
      }
      const cur = existing[0];
      const nextVersion = Number(cur.sync_version ?? 1) + 1;

      await tx.run(
        `UPDATE user_accounts_cache
           SET status = ?, client_updated_at = ?, sync_version = ?
         WHERE id = ?;`,
        [status, now, nextVersion, userId]
      );

      await enqueueOutboxMutation(tx, {
        entityTable: 'user_accounts_cache',
        entityId: userId,
        operation: 'status_transition',
        payload: {
          id: userId,
          status,
          client_updated_at: now,
        },
        baseSyncVersion: Number(cur.sync_version ?? 1),
        dependencyTier: 1,
      });

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: cur.assigned_facility_id ? String(cur.assigned_facility_id) : undefined,
          actionType: 'UPDATE_ACCOUNT_STATUS',
          entityTable: 'user_accounts_cache',
          entityId: userId,
          summary: `${actor.actorName} changed account status for ${String(cur.full_name)} to ${status}`,
        },
        true
      );
    });
  },

  async verifyOfflineCredentials(
    identifier: string,
    password: string,
    facilityId?: string
  ): Promise<
    | { ok: true; account: CachedUserAccount }
    | { ok: false; reason: 'not_found' | 'inactive' | 'invalid_secret' | 'no_offline_verifier' }
  > {
    const cleanIdentifier = identifier.trim().toLowerCase();
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache
       WHERE deleted_at IS NULL
         AND (
           LOWER(username) = ?
           OR LOWER(staff_code) = ?
           OR LOWER(IFNULL(contact_email, '')) = ?
         )
       LIMIT 5;`,
      [cleanIdentifier, cleanIdentifier, cleanIdentifier]
    );

    if (rows.length === 0) {
      return { ok: false, reason: 'not_found' };
    }

    const matchedRow =
      (facilityId
        ? rows.find(
            (r) =>
              !r.assigned_facility_id ||
              String(r.assigned_facility_id) === facilityId
          )
        : rows[0]) || rows[0];

    if (String(matchedRow.status) !== 'Active') {
      return { ok: false, reason: 'inactive' };
    }

    const storedHash = matchedRow.offline_verifier_hash
      ? String(matchedRow.offline_verifier_hash)
      : null;
    if (!storedHash) {
      return { ok: false, reason: 'no_offline_verifier' };
    }

    const valid = await platformKeyProvider.verifySecret(password, storedHash);
    if (!valid) {
      return { ok: false, reason: 'invalid_secret' };
    }

    return { ok: true, account: mapCachedAccount(matchedRow) };
  },
};
