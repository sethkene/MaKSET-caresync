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

export type InvitationStatus = 'not_sent' | 'invited' | 'accepted' | 'completed';

export interface CachedUserAccount {
  id: string;
  authUserId: string | null;
  authLoginEmail: string | null;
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
  invitationStatus: InvitationStatus;
  invitedAt: string | null;
  onboardingCompletedAt: string | null;
  passwordUpdatedAt: string | null;
  mustChangePassword: boolean;
  avatarUrl?: string;
  createdAt: string;
}

function mapCachedAccount(row: Record<string, unknown>): CachedUserAccount {
  const rawInv = row.invitation_status ? String(row.invitation_status) : 'not_sent';
  const invitationStatus: InvitationStatus =
    rawInv === 'invited' || rawInv === 'accepted' || rawInv === 'completed'
      ? rawInv
      : 'not_sent';

  return {
    id: String(row.id),
    authUserId: row.auth_user_id ? String(row.auth_user_id) : null,
    authLoginEmail: row.auth_login_email ? String(row.auth_login_email) : null,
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
    invitationStatus,
    invitedAt: row.invited_at ? String(row.invited_at) : null,
    onboardingCompletedAt: row.onboarding_completed_at
      ? String(row.onboarding_completed_at)
      : null,
    passwordUpdatedAt: row.password_updated_at ? String(row.password_updated_at) : null,
    mustChangePassword: Number(row.must_change_password ?? 0) === 1,
    avatarUrl: row.avatar_url ? String(row.avatar_url) : undefined,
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
    avatarUrl: acc.avatarUrl,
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
    avatarUrl: acc.avatarUrl,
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

  async findByIdentifier(
    identifier: string,
    facilityId?: string
  ): Promise<CachedUserAccount | null> {
    const trimmed = identifier.trim().toLowerCase();
    const clean = trimmed.includes('@') ? trimmed : trimmed.replace(/^@+/, '');
    if (!clean) return null;

    if (clean === 'admin') {
      const supRows = await sqliteClient.query<Record<string, unknown>>(
        `SELECT * FROM user_accounts_cache
         WHERE deleted_at IS NULL AND role = 'supreme_admin'
         ORDER BY created_at ASC
         LIMIT 1;`
      );
      if (supRows.length > 0) {
        return mapCachedAccount(supRows[0]);
      }
    }

    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache
       WHERE deleted_at IS NULL
         AND (
           LOWER(username) = ?
           OR LOWER(staff_code) = ?
           OR LOWER(IFNULL(contact_email, '')) = ?
           OR LOWER(IFNULL(auth_login_email, '')) = ?
         )
       LIMIT 5;`,
      [clean, clean, clean, clean]
    );
    if (rows.length === 0) return null;

    const matchedRow =
      (facilityId
        ? rows.find(
            (r) =>
              !r.assigned_facility_id ||
              String(r.assigned_facility_id) === facilityId
          )
        : rows[0]) || rows[0];
    return mapCachedAccount(matchedRow);
  },

  async findByAuthUserId(authUserId: string): Promise<CachedUserAccount | null> {
    const clean = authUserId.trim();
    if (!clean) return null;
    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT * FROM user_accounts_cache
       WHERE deleted_at IS NULL AND auth_user_id = ?
       LIMIT 1;`,
      [clean]
    );
    return rows.length > 0 ? mapCachedAccount(rows[0]) : null;
  },

  /**
   * Stores user profile and salted PBKDF2-SHA256 offline verifier hash only.
   * Plaintext passwords are NEVER persisted to SQLite.
   */
  async upsertAccount(
    input: {
      id: string;
      authUserId?: string | null;
      authLoginEmail?: string | null;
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
      invitationStatus?: InvitationStatus;
      invitedAt?: string | null;
      onboardingCompletedAt?: string | null;
      passwordUpdatedAt?: string | null;
      mustChangePassword?: boolean;
      avatarUrl?: string | null;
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
    const invitationStatus: InvitationStatus = input.invitationStatus || 'not_sent';

    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `DELETE FROM user_accounts_cache
          WHERE id <> ?
            AND (
              LOWER(username) = LOWER(?)
              OR LOWER(staff_code) = LOWER(?)
              OR (? IS NOT NULL AND auth_user_id = ?)
            );`,
        [
          input.id,
          input.username,
          staffCode,
          input.authUserId ?? null,
          input.authUserId ?? null,
        ]
      );

      await tx.run(
        `INSERT INTO user_accounts_cache (
          id, auth_user_id, auth_login_email, staff_code, username, full_name, contact_email, role, status,
          assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name,
          perm_patients, perm_clinical_encounters, perm_laboratory, perm_pharmacy,
          perm_referrals, perm_reports_dashboards, perm_manage_staff,
          offline_verifier_hash, invitation_status, invited_at, onboarding_completed_at,
          password_updated_at, must_change_password, avatar_url, created_at, client_updated_at, sync_version
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
        ON CONFLICT(id) DO UPDATE SET
          auth_user_id = COALESCE(excluded.auth_user_id, user_accounts_cache.auth_user_id),
          auth_login_email = COALESCE(excluded.auth_login_email, user_accounts_cache.auth_login_email),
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
          invitation_status = CASE
            WHEN excluded.invitation_status = 'completed' THEN 'completed'
            WHEN excluded.invitation_status = 'accepted' AND user_accounts_cache.invitation_status <> 'completed' THEN 'accepted'
            WHEN excluded.invitation_status = 'invited' AND user_accounts_cache.invitation_status = 'not_sent' THEN 'invited'
            ELSE user_accounts_cache.invitation_status
          END,
          invited_at = COALESCE(excluded.invited_at, user_accounts_cache.invited_at),
          onboarding_completed_at = COALESCE(excluded.onboarding_completed_at, user_accounts_cache.onboarding_completed_at),
          password_updated_at = COALESCE(excluded.password_updated_at, user_accounts_cache.password_updated_at),
          must_change_password = CASE
            WHEN excluded.onboarding_completed_at IS NOT NULL AND excluded.must_change_password = 0 THEN 0
            ELSE excluded.must_change_password
          END,
          avatar_url = COALESCE(excluded.avatar_url, user_accounts_cache.avatar_url),
          client_updated_at = excluded.client_updated_at,
          sync_version = user_accounts_cache.sync_version + 1;`,
        [
          input.id,
          input.authUserId ?? null,
          input.authLoginEmail ?? null,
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
          invitationStatus,
          input.invitedAt ?? null,
          input.onboardingCompletedAt ?? null,
          input.passwordUpdatedAt ?? null,
          input.mustChangePassword ? 1 : 0,
          input.avatarUrl ?? null,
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
    actor: { actorId?: string; actorName: string },
    options?: { enqueueSync?: boolean }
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

      if (options?.enqueueSync !== false) {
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
      }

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
    actor: { actorId?: string; actorName: string },
    options?: { enqueueSync?: boolean }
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

      if (options?.enqueueSync !== false) {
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
      }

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

  async updateAccountDetails(
    userId: string,
    updates: {
      fullName: string;
      username: string;
      contactEmail?: string | null;
      authLoginEmail?: string | null;
      role: string;
      status: StaffStatus;
      assignedStateId?: string | null;
      assignedLgaId?: string | null;
      assignedFacilityId?: string | null;
      facilityName?: string;
    },
    actor: { actorId?: string; actorName: string },
    options?: { enqueueSync?: boolean; newPassword?: string }
  ): Promise<void> {
    const now = new Date().toISOString();
    const verifierHash =
      options?.newPassword && options.newPassword.trim().length >= 6
        ? await platformKeyProvider.deriveVerifierHash(options.newPassword.trim())
        : null;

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
            SET full_name = ?,
                username = ?,
                contact_email = ?,
                auth_login_email = ?,
                role = ?,
                status = ?,
                assigned_state_id = ?,
                assigned_lga_id = ?,
                assigned_facility_id = ?,
                facility_name = ?,
                offline_verifier_hash = COALESCE(?, offline_verifier_hash),
                client_updated_at = ?,
                sync_version = ?
          WHERE id = ?;`,
        [
          updates.fullName,
          updates.username,
          updates.contactEmail ?? null,
          updates.authLoginEmail ?? (updates.contactEmail || null),
          updates.role,
          updates.status,
          updates.assignedStateId ?? null,
          updates.assignedLgaId ?? null,
          updates.assignedFacilityId ?? null,
          updates.facilityName ?? '',
          verifierHash,
          now,
          nextVersion,
          userId,
        ]
      );

      if (options?.enqueueSync !== false) {
        await enqueueOutboxMutation(tx, {
          entityTable: 'user_accounts_cache',
          entityId: userId,
          operation: 'upsert',
          payload: {
            id: userId,
            action: 'update_account',
            fullName: updates.fullName,
            username: updates.username,
            contactEmail: updates.contactEmail ?? null,
            authLoginEmail: updates.authLoginEmail ?? null,
            role: updates.role,
            status: updates.status,
            assignedStateId: updates.assignedStateId ?? null,
            assignedLgaId: updates.assignedLgaId ?? null,
            assignedFacilityId: updates.assignedFacilityId ?? null,
            facilityName: updates.facilityName ?? '',
            client_updated_at: now,
          },
          baseSyncVersion: Number(cur.sync_version ?? 1),
          dependencyTier: 1,
        });
      }

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: updates.assignedFacilityId || undefined,
          actionType: 'UPDATE_ADMIN_ACCOUNT',
          entityTable: 'user_accounts_cache',
          entityId: userId,
          summary: `${actor.actorName} updated account ${updates.fullName} (@${updates.username})`,
        },
        true
      );
    });
  },

  async softDeleteAccount(
    userId: string,
    actor: { actorId?: string; actorName: string },
    options?: { enqueueSync?: boolean }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      const existing = await tx.query<Record<string, unknown>>(
        `SELECT id, full_name, username, assigned_facility_id, sync_version FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
        [userId]
      );
      if (existing.length === 0) return;
      const cur = existing[0];

      await tx.run(
        `UPDATE user_accounts_cache
            SET status = 'Terminated',
                deleted_at = ?,
                client_updated_at = ?,
                sync_version = ?
          WHERE id = ?;`,
        [now, now, Number(cur.sync_version ?? 1) + 1, userId]
      );

      await tx.run(
        `DELETE FROM local_sync_outbox
          WHERE entity_table = 'user_accounts_cache' AND entity_id = ?;`,
        [userId]
      );

      if (options?.enqueueSync !== false) {
        await enqueueOutboxMutation(tx, {
          entityTable: 'user_accounts_cache',
          entityId: userId,
          operation: 'delete',
          payload: {
            id: userId,
            action: 'delete_account',
            deleted_at: now,
            client_updated_at: now,
          },
          baseSyncVersion: Number(cur.sync_version ?? 1),
          dependencyTier: 1,
        });
      }

      await insertAuditLogTx(
        tx,
        {
          actorId: actor.actorId,
          actorName: actor.actorName,
          facilityId: cur.assigned_facility_id ? String(cur.assigned_facility_id) : undefined,
          actionType: 'ARCHIVE_ACCOUNT',
          entityTable: 'user_accounts_cache',
          entityId: userId,
          summary: `${actor.actorName} archived account ${String(cur.full_name)} (@${String(cur.username)})`,
        },
        true
      );
    });
  },

  async bindAuthUser(
    accountId: string,
    authUserId: string,
    authLoginEmail?: string | null,
    invitationMeta?: {
      invitationStatus?: InvitationStatus;
      invitedAt?: string | null;
      onboardingCompletedAt?: string | null;
      passwordUpdatedAt?: string | null;
      mustChangePassword?: boolean;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.run(
      `UPDATE user_accounts_cache
          SET auth_user_id = ?,
              auth_login_email = COALESCE(?, auth_login_email),
              invitation_status = COALESCE(?, invitation_status),
              invited_at = COALESCE(?, invited_at),
              onboarding_completed_at = COALESCE(?, onboarding_completed_at),
              password_updated_at = COALESCE(?, password_updated_at),
              must_change_password = COALESCE(?, must_change_password),
              client_updated_at = ?
        WHERE id = ?;`,
      [
        authUserId,
        authLoginEmail ?? null,
        invitationMeta?.invitationStatus ?? null,
        invitationMeta?.invitedAt ?? null,
        invitationMeta?.onboardingCompletedAt ?? null,
        invitationMeta?.passwordUpdatedAt ?? null,
        invitationMeta?.mustChangePassword === undefined
          ? null
          : invitationMeta.mustChangePassword
            ? 1
            : 0,
        now,
        accountId,
      ]
    );
  },

  async updateAccountPasswordAndOnboarding(
    accountId: string,
    rawNewPassword?: string | null,
    meta?: {
      onboardingCompletedAt?: string | null;
      passwordUpdatedAt?: string | null;
      mustChangePassword?: boolean;
      invitationStatus?: InvitationStatus;
    }
  ): Promise<void> {
    const now = new Date().toISOString();
    const verifierHash =
      rawNewPassword && rawNewPassword.trim().length > 0
        ? await platformKeyProvider.deriveVerifierHash(rawNewPassword.trim())
        : null;

    await sqliteClient.run(
      `UPDATE user_accounts_cache
          SET offline_verifier_hash = COALESCE(?, offline_verifier_hash),
              invitation_status = COALESCE(?, invitation_status),
              onboarding_completed_at = COALESCE(?, onboarding_completed_at),
              password_updated_at = COALESCE(?, password_updated_at),
              must_change_password = COALESCE(?, must_change_password),
              client_updated_at = ?
        WHERE id = ?;`,
      [
        verifierHash,
        meta?.invitationStatus ?? null,
        meta?.onboardingCompletedAt ?? null,
        meta?.passwordUpdatedAt ?? null,
        meta?.mustChangePassword === undefined
          ? null
          : meta.mustChangePassword
            ? 1
            : 0,
        now,
        accountId,
      ]
    );
  },

  async updateAccountAvatar(
    accountId: string,
    avatarUrl: string | null
  ): Promise<void> {
    const now = new Date().toISOString();
    await sqliteClient.withTransaction(async (tx) => {
      await tx.run(
        `UPDATE user_accounts_cache
            SET avatar_url = ?,
                client_updated_at = ?
          WHERE id = ? OR staff_code = ?;`,
        [avatarUrl || null, now, accountId, accountId]
      );
      await enqueueOutboxMutation(tx, {
        entityTable: 'user_accounts_cache',
        entityId: accountId,
        operation: 'upsert',
        payload: {
          id: accountId,
          action: 'update_avatar',
          avatar_url: avatarUrl || null,
          client_updated_at: now,
        },
        dependencyTier: 1,
      });
    });
  },

  async verifyOfflineCredentials(
    identifier: string,
    password: string,
    facilityId?: string
  ): Promise<
    | { ok: true; account: CachedUserAccount }
    | {
        ok: false;
        reason: 'not_found' | 'inactive' | 'invalid_secret' | 'no_offline_verifier';
        status?: StaffStatus;
        account?: CachedUserAccount;
      }
  > {
    const cleanIdentifier = identifier.trim().toLowerCase();
    const matched = await this.findByIdentifier(cleanIdentifier, facilityId);

    if (!matched) {
      return { ok: false, reason: 'not_found' };
    }

    if (matched.status !== 'Active') {
      return { ok: false, reason: 'inactive', status: matched.status, account: matched };
    }

    const rows = await sqliteClient.query<Record<string, unknown>>(
      `SELECT offline_verifier_hash FROM user_accounts_cache WHERE id = ? LIMIT 1;`,
      [matched.id]
    );
    const storedHash = rows[0]?.offline_verifier_hash
      ? String(rows[0].offline_verifier_hash)
      : null;
    if (!storedHash) {
      return { ok: false, reason: 'no_offline_verifier', account: matched };
    }

    const valid = await platformKeyProvider.verifySecret(password, storedHash);
    if (!valid) {
      return { ok: false, reason: 'invalid_secret', account: matched };
    }

    return { ok: true, account: matched };
  },
};
