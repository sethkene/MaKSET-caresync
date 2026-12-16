import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

interface StateSeedPayload {
  id: string;
  name: string;
  code: string;
  zone: string;
}

interface LgaSeedPayload {
  id: string;
  stateId: string;
  name: string;
  code: string;
}

interface FacilitySeedPayload {
  id: string;
  code: string;
  name: string;
  type: 'PHC' | 'Hospital' | 'Other';
  customTypeLabel?: string | null;
  stateId: string;
  stateName: string;
  lgaId: string;
  lgaName: string;
  ward: string;
  address: string;
  status: string;
  adminName?: string | null;
  adminEmail?: string | null;
}

interface ProvisionPayload {
  action:
    | 'provision'
    | 'set_status'
    | 'update_permissions'
    | 'update_account'
    | 'delete_account'
    | 'resend_invite'
    | 'reset_password'
    | 'sign_in';
  identifier?: string;
  accountId?: string;
  staffCode?: string;
  username?: string;
  fullName?: string;
  contactEmail?: string | null;
  authLoginEmail?: string | null;
  password?: string;
  sendInvite?: boolean;
  inviteRedirectTo?: string;
  role?: string;
  status?: 'Active' | 'Suspended' | 'Terminated' | 'Blocked';
  assignedStateId?: string | null;
  assignedLgaId?: string | null;
  assignedFacilityId?: string | null;
  facilityName?: string;
  stateRecord?: StateSeedPayload;
  lgaRecord?: LgaSeedPayload;
  facilityRecord?: FacilitySeedPayload;
  permissions?: {
    patients?: boolean;
    clinicalEncounters?: boolean;
    laboratory?: boolean;
    pharmacy?: boolean;
    referrals?: boolean;
    reportsDashboards?: boolean;
    manageStaff?: boolean;
  };
}

function isTrustedPreviewOrigin(parsed: URL): boolean {
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    /^ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/.test(host) ||
    host === 'ai.studio' ||
    host.endsWith('.ai.studio')
  );
}

function resolveAllowedOrigin(req: Request): string | null {
  const origin = req.headers.get('Origin')?.trim() || '';
  if (!origin) return null;

  const configured = (Deno.env.get('MAKSET_ALLOWED_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (configured.length > 0) {
    if (
      configured.includes(origin) ||
      origin === 'capacitor://localhost' ||
      origin === 'ionic://localhost'
    ) {
      return origin;
    }
    return null;
  }

  try {
    const parsed = new URL(origin);
    if (
      origin === 'capacitor://localhost' ||
      origin === 'ionic://localhost' ||
      (parsed.protocol === 'http:' &&
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) ||
      isTrustedPreviewOrigin(parsed)
    ) {
      return origin;
    }
  } catch {
    return null;
  }
  return null;
}

function buildCorsHeaders(req: Request): Record<string, string> {
  const allowedOrigin = resolveAllowedOrigin(req);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type, x-retry-count, traceparent, tracestate, baggage, x-region',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
  if (allowedOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedOrigin;
  }
  return headers;
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...buildCorsHeaders(req), 'Content-Type': 'application/json' },
  });
}

function buildCanonicalEmail(payload: ProvisionPayload): string {
  const candidate =
    payload.authLoginEmail?.trim().toLowerCase() ||
    payload.contactEmail?.trim().toLowerCase();
  if (candidate && candidate.includes('@')) {
    return candidate;
  }
  const slug = (payload.username || payload.staffCode || payload.accountId || 'staff')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  return `${slug || 'staff'}@staff.makset.ng`;
}

function isValidRealEmail(email: string): boolean {
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && !email.endsWith('@staff.makset.ng');
}

function formatInviteErrorMessage(rawMessage?: string): string {
  const msg = (rawMessage || '').trim();
  const lower = msg.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('over_email_send_rate_limit')) {
    return 'Email sending rate limit reached in Supabase Auth. Wait a few minutes or configure custom SMTP in Supabase Auth Settings, then try again.';
  }
  if (lower.includes('error sending invite email') || lower.includes('smtp')) {
    return 'Unable to send invitation email from Supabase Auth. Check your Supabase Auth Email/SMTP settings and try again.';
  }
  return msg || 'Unable to send Supabase Auth invitation email';
}

function resolveSafeInviteRedirect(req: Request, requested?: string): string | undefined {
  const envDefault = Deno.env.get('MAKSET_INVITE_REDIRECT_URL')?.trim();
  const configuredOrigins = (Deno.env.get('MAKSET_ALLOWED_ORIGINS') || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const candidates = [requested?.trim(), envDefault].filter(Boolean) as string[];

  for (const candidate of candidates) {
    try {
      if (candidate.startsWith('ng.makset.phc://')) {
        return candidate;
      }
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'https:') continue;
      const reqOrigin = resolveAllowedOrigin(req);
      const isExplicitlyConfigured =
        (envDefault && candidate === envDefault) ||
        configuredOrigins.includes(parsed.origin);
      const isAllowedFallback =
        configuredOrigins.length === 0 &&
        (isTrustedPreviewOrigin(parsed) || (reqOrigin && parsed.origin === reqOrigin));
      if (isExplicitlyConfigured || isAllowedFallback) {
        return parsed.toString();
      }
    } catch {
      // Ignore malformed candidate
    }
  }

  const origin = resolveAllowedOrigin(req);
  if (origin && origin.startsWith('https://') && origin !== 'https://localhost') {
    return `${origin}/invite`;
  }
  return envDefault || undefined;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  try {

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || serviceRoleKey;

  if (!supabaseUrl || !serviceRoleKey || !anonKey) {
    return jsonResponse(req, { error: 'Supabase environment not configured' }, 500);
  }

  let payload: ProvisionPayload;
  try {
    payload = (await req.json()) as ProvisionPayload;
  } catch {
    return jsonResponse(req, { error: 'Invalid JSON request body' }, 400);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  if (payload.action === 'sign_in') {
    const rawIdent = typeof payload.identifier === 'string' ? payload.identifier.trim() : '';
    const rawPassword = typeof payload.password === 'string' ? payload.password : '';
    const cleanIdent = rawIdent.includes('@')
      ? rawIdent.toLowerCase()
      : rawIdent.replace(/^@+/, '').trim().toLowerCase();

    if (!cleanIdent || !rawPassword.trim()) {
      return jsonResponse(
        req,
        {
          ok: false,
          error:
            'Invalid username, staff ID, or password. If you were just invited, open your activation email first.',
        },
        401
      );
    }

    let candidateEmail: string | null = null;
    let candidateAuthUserId: string | null = null;

    if (cleanIdent === 'admin') {
      const { data: supAcc } = await adminClient
        .from('user_accounts')
        .select('auth_login_email, contact_email, auth_user_id')
        .eq('role', 'supreme_admin')
        .is('deleted_at', null)
        .order('created_at', { ascending: true })
        .limit(1)
        .maybeSingle();

      candidateEmail = supAcc?.auth_login_email || supAcc?.contact_email || null;
      candidateAuthUserId = supAcc?.auth_user_id || null;
    } else {
      const escapedIdent = cleanIdent.replace(/([%_\\])/g, '\\$1');
      const [byUsername, byStaffCode, byAuthEmail, byContactEmail] = await Promise.all([
        adminClient
          .from('user_accounts')
          .select('id, username, staff_code, auth_login_email, contact_email, auth_user_id, created_at')
          .is('deleted_at', null)
          .ilike('username', escapedIdent)
          .limit(5),
        adminClient
          .from('user_accounts')
          .select('id, username, staff_code, auth_login_email, contact_email, auth_user_id, created_at')
          .is('deleted_at', null)
          .ilike('staff_code', escapedIdent)
          .limit(5),
        adminClient
          .from('user_accounts')
          .select('id, username, staff_code, auth_login_email, contact_email, auth_user_id, created_at')
          .is('deleted_at', null)
          .ilike('auth_login_email', escapedIdent)
          .limit(5),
        adminClient
          .from('user_accounts')
          .select('id, username, staff_code, auth_login_email, contact_email, auth_user_id, created_at')
          .is('deleted_at', null)
          .ilike('contact_email', escapedIdent)
          .limit(5),
      ]);

      const matchedRows = [
        ...(byUsername.data || []),
        ...(byStaffCode.data || []),
        ...(byAuthEmail.data || []),
        ...(byContactEmail.data || []),
      ];

      const exact = matchedRows.find((row) => {
        const u = String(row.username || '').trim().toLowerCase();
        const sc = String(row.staff_code || '').trim().toLowerCase();
        const ae = String(row.auth_login_email || '').trim().toLowerCase();
        const ce = String(row.contact_email || '').trim().toLowerCase();
        return u === cleanIdent || sc === cleanIdent || ae === cleanIdent || ce === cleanIdent;
      });

      if (exact) {
        candidateEmail = exact.auth_login_email || exact.contact_email || null;
        candidateAuthUserId = exact.auth_user_id || null;
      }
    }

    if (!candidateEmail && candidateAuthUserId) {
      const { data: authData } = await adminClient.auth.admin.getUserById(candidateAuthUserId);
      candidateEmail = authData?.user?.email || null;
    }

    if (!candidateEmail) {
      return jsonResponse(
        req,
        {
          ok: false,
          error:
            'Invalid username, staff ID, or password. If you were just invited, open your activation email first.',
        },
        401
      );
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: signInData, error: signInErr } = await authClient.auth.signInWithPassword({
      email: candidateEmail.trim().toLowerCase(),
      password: rawPassword,
    });

    if (signInErr || !signInData?.session) {
      return jsonResponse(
        req,
        {
          ok: false,
          error:
            'Invalid username, staff ID, or password. If you were just invited, open your activation email first.',
        },
        401
      );
    }

    return jsonResponse(req, {
      ok: true,
      session: {
        access_token: signInData.session.access_token,
        refresh_token: signInData.session.refresh_token,
      },
    });
  }

  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!jwt) {
    return jsonResponse(req, { error: 'Missing Authorization bearer token' }, 401);
  }

  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const {
    data: { user: callerAuthUser },
    error: callerErr,
  } = await callerClient.auth.getUser();

  if (callerErr || !callerAuthUser) {
    return jsonResponse(req, { error: 'Invalid or expired caller session' }, 401);
  }

  const { data: callerAcc, error: accErr } = await adminClient
    .from('user_accounts')
    .select('id, full_name, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, perm_manage_staff')
    .eq('auth_user_id', callerAuthUser.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (accErr || !callerAcc || callerAcc.status !== 'Active') {
    return jsonResponse(req, { error: 'Caller is not an active MaKSET user' }, 403);
  }

  const isSupreme = callerAcc.role === 'supreme_admin';
  const isFacilityManager =
    callerAcc.role === 'facility_admin' ||
    callerAcc.role === 'oc' ||
    (callerAcc.perm_manage_staff === true &&
      ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(callerAcc.role));

  if (!isSupreme && !isFacilityManager) {
    return jsonResponse(req, { error: 'Insufficient privileges to manage staff accounts' }, 403);
  }

  if (!payload.accountId) {
    return jsonResponse(req, { error: 'accountId is required' }, 400);
  }

  if (payload.action === 'set_status') {
    const nextStatus = payload.status;
    if (!nextStatus || !['Active', 'Suspended', 'Terminated', 'Blocked'].includes(nextStatus)) {
      return jsonResponse(req, { error: 'Invalid target status' }, 400);
    }

    const { data: targetAcc } = await adminClient
      .from('user_accounts')
      .select('id, auth_user_id, role, assigned_facility_id, full_name')
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!targetAcc) {
      return jsonResponse(req, { error: 'Target user account not found in cloud registry' }, 404);
    }

    if (targetAcc.id === callerAcc.id && nextStatus !== 'Active') {
      return jsonResponse(req, { error: 'You cannot suspend or deactivate your own signed-in account.' }, 400);
    }

    if (!isSupreme) {
      if (
        targetAcc.id === callerAcc.id ||
        targetAcc.assigned_facility_id !== callerAcc.assigned_facility_id ||
        !['nurse', 'lab', 'pharm', 'asst'].includes(targetAcc.role)
      ) {
        return jsonResponse(req, { error: 'Forbidden outside assigned facility staff scope' }, 403);
      }
    }

    await adminClient
      .from('user_accounts')
      .update({ status: nextStatus })
      .eq('id', targetAcc.id);

    if (targetAcc.auth_user_id) {
      await adminClient.auth.admin.updateUserById(targetAcc.auth_user_id, {
        ban_duration: nextStatus === 'Active' ? 'none' : '876000h',
      });
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetAcc.assigned_facility_id,
      action_type: 'SYNC_AUTH_ACCOUNT_STATUS',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} set auth status for ${targetAcc.full_name} to ${nextStatus}`,
    });

    return jsonResponse(req, { ok: true, accountId: targetAcc.id, status: nextStatus });
  }

  if (payload.action === 'update_account') {
    if (!isSupreme) {
      return jsonResponse(req, { error: 'Only Supreme Admin can edit administrative accounts.' }, 403);
    }

    const { data: targetAcc, error: targetErr } = await adminClient
      .from('user_accounts')
      .select(
        'id, auth_user_id, full_name, username, contact_email, auth_login_email, role, status, assigned_state_id, assigned_lga_id, assigned_facility_id, facility_name'
      )
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (targetErr || !targetAcc) {
      return jsonResponse(req, { error: 'Target account not found in cloud registry.' }, 404);
    }

    const cleanFullName = (payload.fullName ?? targetAcc.full_name ?? '').trim();
    const cleanUsername = (payload.username ?? targetAcc.username ?? '').trim().toLowerCase();
    const nextRole = payload.role ?? targetAcc.role;
    const nextStatus = payload.status ?? targetAcc.status;
    const validRoles = [
      'supreme_admin',
      'lga_admin',
      'state_admin',
      'fmoh_admin',
      'ncdc_admin',
      'facility_admin',
      'oc',
      'nurse',
      'lab',
      'pharm',
      'asst',
    ];

    if (!cleanFullName || !cleanUsername) {
      return jsonResponse(req, { error: 'Full name and username are required.' }, 400);
    }
    if (!validRoles.includes(nextRole)) {
      return jsonResponse(req, { error: 'Invalid target account role.' }, 400);
    }
    if (targetAcc.id === callerAcc.id && (nextRole !== callerAcc.role || nextStatus !== 'Active')) {
      return jsonResponse(
        req,
        { error: 'You cannot demote or suspend your own active Supreme Admin account.' },
        400
      );
    }

    const cleanContactEmail =
      payload.contactEmail !== undefined
        ? (payload.contactEmail || '').trim().toLowerCase() || null
        : targetAcc.contact_email;
    const nextAuthEmail = (
      payload.authLoginEmail?.trim().toLowerCase() ||
      cleanContactEmail ||
      targetAcc.auth_login_email ||
      `${cleanUsername}@staff.makset.ng`
    )
      .trim()
      .toLowerCase();

    if (cleanContactEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cleanContactEmail)) {
      return jsonResponse(req, { error: 'Enter a valid email address.' }, 400);
    }

    const escapedUsername = cleanUsername.replace(/([%_\\])/g, '\\$1');
    const escapedEmail = nextAuthEmail.replace(/([%_\\])/g, '\\$1');

    const [{ data: usernameConflict }, { data: emailConflict }] = await Promise.all([
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('username', escapedUsername)
        .is('deleted_at', null)
        .neq('id', targetAcc.id)
        .limit(1)
        .maybeSingle(),
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('auth_login_email', escapedEmail)
        .is('deleted_at', null)
        .neq('id', targetAcc.id)
        .limit(1)
        .maybeSingle(),
    ]);

    if (usernameConflict) {
      return jsonResponse(
        req,
        { error: `Username "@${cleanUsername}" is already used by another account.` },
        409
      );
    }
    if (emailConflict) {
      return jsonResponse(
        req,
        { error: `Email "${nextAuthEmail}" is already assigned to another account.` },
        409
      );
    }

    const nextStateId =
      payload.assignedStateId !== undefined ? payload.assignedStateId : targetAcc.assigned_state_id;
    const nextLgaId =
      payload.assignedLgaId !== undefined ? payload.assignedLgaId : targetAcc.assigned_lga_id;
    const nextFacilityId =
      payload.assignedFacilityId !== undefined
        ? payload.assignedFacilityId
        : targetAcc.assigned_facility_id;
    const nextFacilityName =
      payload.facilityName !== undefined ? payload.facilityName : targetAcc.facility_name;

    if (targetAcc.auth_user_id) {
      const authUpdate: {
        email?: string;
        email_confirm?: boolean;
        password?: string;
        ban_duration?: string;
        user_metadata: Record<string, unknown>;
      } = {
        user_metadata: {
          makset_account_id: targetAcc.id,
          onboarding_role: nextRole,
          assigned_facility_id: nextFacilityId,
          full_name: cleanFullName,
        },
        ban_duration: nextStatus === 'Active' ? 'none' : '876000h',
      };
      if (nextAuthEmail && nextAuthEmail !== (targetAcc.auth_login_email || '').toLowerCase()) {
        authUpdate.email = nextAuthEmail;
        authUpdate.email_confirm = true;
      }
      if (payload.password && payload.password.trim().length >= 8) {
        authUpdate.password = payload.password.trim();
      }
      const { error: authUpdErr } = await adminClient.auth.admin.updateUserById(
        targetAcc.auth_user_id,
        authUpdate
      );
      if (authUpdErr) {
        return jsonResponse(
          req,
          { error: `Unable to update Supabase Auth account: ${authUpdErr.message}` },
          400
        );
      }
    }

    const { error: updErr } = await adminClient
      .from('user_accounts')
      .update({
        full_name: cleanFullName,
        username: cleanUsername,
        contact_email: cleanContactEmail,
        auth_login_email: nextAuthEmail,
        role: nextRole,
        status: nextStatus,
        assigned_state_id: nextStateId,
        assigned_lga_id: nextLgaId,
        assigned_facility_id: nextFacilityId,
        facility_name: nextFacilityName || '',
      })
      .eq('id', targetAcc.id);

    if (updErr) {
      return jsonResponse(req, { error: updErr.message }, 400);
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: nextFacilityId,
      action_type: 'UPDATE_ADMIN_ACCOUNT',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} updated account ${cleanFullName} (@${cleanUsername}, ${nextRole})`,
    });

    return jsonResponse(req, {
      ok: true,
      accountId: targetAcc.id,
      authUserId: targetAcc.auth_user_id,
      authLoginEmail: nextAuthEmail,
    });
  }

  if (payload.action === 'delete_account') {
    if (!isSupreme) {
      return jsonResponse(req, { error: 'Only Supreme Admin can archive or delete accounts.' }, 403);
    }
    if (payload.accountId === callerAcc.id) {
      return jsonResponse(req, { error: 'You cannot archive or delete your own signed-in account.' }, 400);
    }

    const { data: targetAcc } = await adminClient
      .from('user_accounts')
      .select('id, auth_user_id, full_name, username, assigned_facility_id')
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!targetAcc) {
      return jsonResponse(req, { ok: true, accountId: payload.accountId });
    }

    const nowIso = new Date().toISOString();
    const { error: delErr } = await adminClient
      .from('user_accounts')
      .update({
        status: 'Terminated',
        deleted_at: nowIso,
      })
      .eq('id', targetAcc.id);

    if (delErr) {
      return jsonResponse(req, { error: delErr.message }, 400);
    }

    if (targetAcc.auth_user_id) {
      await adminClient.auth.admin.updateUserById(targetAcc.auth_user_id, {
        ban_duration: '876000h',
      });
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetAcc.assigned_facility_id,
      action_type: 'ARCHIVE_ACCOUNT',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} archived account ${targetAcc.full_name} (@${targetAcc.username})`,
    });

    return jsonResponse(req, { ok: true, accountId: targetAcc.id, deletedAt: nowIso });
  }

  if (payload.action === 'update_permissions') {
    const perms = payload.permissions || {};
    const { data: targetAcc } = await adminClient
      .from('user_accounts')
      .select('id, role, assigned_facility_id, full_name')
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (!targetAcc) {
      return jsonResponse(req, { error: 'Target user account not found in cloud registry' }, 404);
    }

    if (!isSupreme) {
      if (
        targetAcc.id === callerAcc.id ||
        targetAcc.assigned_facility_id !== callerAcc.assigned_facility_id ||
        !['nurse', 'lab', 'pharm', 'asst'].includes(targetAcc.role)
      ) {
        return jsonResponse(req, { error: 'Forbidden outside assigned facility staff scope' }, 403);
      }
    }

    const { error: permErr } = await adminClient
      .from('user_accounts')
      .update({
        perm_patients: Boolean(perms.patients),
        perm_clinical_encounters: Boolean(perms.clinicalEncounters),
        perm_laboratory: Boolean(perms.laboratory),
        perm_pharmacy: Boolean(perms.pharmacy),
        perm_referrals: Boolean(perms.referrals),
        perm_reports_dashboards: Boolean(perms.reportsDashboards),
        perm_manage_staff: Boolean(perms.manageStaff),
      })
      .eq('id', targetAcc.id);

    if (permErr) {
      return jsonResponse(req, { error: permErr.message }, 400);
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetAcc.assigned_facility_id,
      action_type: 'UPDATE_STAFF_PERMISSIONS',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} updated access permissions for ${targetAcc.full_name}`,
    });

    return jsonResponse(req, { ok: true, accountId: targetAcc.id });
  }

  if (payload.action === 'resend_invite') {
    const { data: targetAcc, error: targetErr } = await adminClient
      .from('user_accounts')
      .select(
        'id, auth_user_id, staff_code, username, full_name, contact_email, auth_login_email, role, status, assigned_facility_id, invitation_status, onboarding_completed_at'
      )
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (targetErr || !targetAcc) {
      return jsonResponse(req, { error: 'Target account not found in cloud registry.' }, 404);
    }

    if (targetAcc.status !== 'Active') {
      return jsonResponse(
        req,
        { error: `Cannot resend an invitation for a ${targetAcc.status} account. Activate the account first.` },
        400
      );
    }

    if (!isSupreme) {
      if (
        targetAcc.id === callerAcc.id ||
        targetAcc.assigned_facility_id !== callerAcc.assigned_facility_id ||
        !['nurse', 'lab', 'pharm', 'asst'].includes(targetAcc.role)
      ) {
        return jsonResponse(req, { error: 'Forbidden outside assigned facility staff scope.' }, 403);
      }
    }

    const targetEmail = (targetAcc.contact_email || targetAcc.auth_login_email || '')
      .trim()
      .toLowerCase();

    if (!isValidRealEmail(targetEmail)) {
      return jsonResponse(
        req,
        { error: 'This account does not have a valid email address for invitation delivery.' },
        400
      );
    }

    const baseRedirect = resolveSafeInviteRedirect(req, payload.inviteRedirectTo);
    const inviteMetadata = {
      makset_account_id: targetAcc.id,
      staff_code: targetAcc.staff_code || targetAcc.id,
      onboarding_role: targetAcc.role,
      assigned_facility_id: targetAcc.assigned_facility_id,
      full_name: targetAcc.full_name,
    };

    let authUserId = targetAcc.auth_user_id || null;
    let deliveryKind: 'invite' | 'recovery' = 'invite';

    if (!targetAcc.onboarding_completed_at) {
      const { data: inviteData, error: inviteErr } =
        await adminClient.auth.admin.inviteUserByEmail(targetEmail, {
          redirectTo: baseRedirect,
          data: inviteMetadata,
        });

      if (!inviteErr && inviteData?.user) {
        authUserId = inviteData.user.id;
      } else if (
        inviteErr &&
        (inviteErr.message || '').toLowerCase().includes('already been registered')
      ) {
        // User already exists in Supabase Auth; update metadata and send a fresh recovery/setup email link
        if (authUserId) {
          await adminClient.auth.admin.updateUserById(authUserId, {
            user_metadata: inviteMetadata,
          });
        }
        const recoveryRedirect = baseRedirect
          ? `${baseRedirect}${baseRedirect.includes('?') ? '&' : '?'}flow=recovery`
          : undefined;
        const authClient = createClient(supabaseUrl, anonKey, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const { error: recErr } = await authClient.auth.resetPasswordForEmail(targetEmail, {
          redirectTo: recoveryRedirect,
        });
        if (recErr) {
          return jsonResponse(req, { error: formatInviteErrorMessage(recErr.message) }, 400);
        }
        deliveryKind = 'recovery';
      } else {
        return jsonResponse(req, { error: formatInviteErrorMessage(inviteErr?.message) }, 400);
      }
    } else {
      // Account has already completed onboarding; send a password recovery email link
      const recoveryRedirect = baseRedirect
        ? `${baseRedirect}${baseRedirect.includes('?') ? '&' : '?'}flow=recovery`
        : undefined;
      const authClient = createClient(supabaseUrl, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error: recErr } = await authClient.auth.resetPasswordForEmail(targetEmail, {
        redirectTo: recoveryRedirect,
      });
      if (recErr) {
        return jsonResponse(req, { error: formatInviteErrorMessage(recErr.message) }, 400);
      }
      deliveryKind = 'recovery';
    }

    const nowIso = new Date().toISOString();
    const nextInvStatus = targetAcc.onboarding_completed_at ? targetAcc.invitation_status : 'invited';
    await adminClient
      .from('user_accounts')
      .update({
        auth_user_id: authUserId,
        auth_login_email: targetEmail,
        invitation_status: nextInvStatus,
        invited_at: nowIso,
        must_change_password: true,
      })
      .eq('id', targetAcc.id);

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetAcc.assigned_facility_id,
      action_type: 'RESEND_STAFF_INVITE',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} resent ${deliveryKind === 'invite' ? 'onboarding invitation' : 'account recovery link'} to ${targetAcc.full_name}`,
    });

    return jsonResponse(req, {
      ok: true,
      accountId: targetAcc.id,
      authUserId,
      authLoginEmail: targetEmail,
      invitationStatus: nextInvStatus,
      invitedAt: nowIso,
      mustChangePassword: true,
      deliveryKind,
    });
  }

  if (payload.action === 'reset_password') {
    const cleanPassword = (payload.password || '').trim();
    if (cleanPassword.length < 8) {
      return jsonResponse(
        req,
        { error: 'Temporary password must be at least 8 characters.' },
        400
      );
    }

    const { data: targetAcc, error: targetErr } = await adminClient
      .from('user_accounts')
      .select(
        'id, auth_user_id, staff_code, username, full_name, contact_email, auth_login_email, role, status, assigned_facility_id'
      )
      .eq('id', payload.accountId)
      .is('deleted_at', null)
      .maybeSingle();

    if (targetErr || !targetAcc) {
      return jsonResponse(req, { error: 'Target account not found in cloud registry.' }, 404);
    }

    if (targetAcc.status !== 'Active') {
      return jsonResponse(
        req,
        { error: `Cannot reset password for a ${targetAcc.status} account. Activate the account first.` },
        400
      );
    }

    if (!isSupreme) {
      if (
        targetAcc.id === callerAcc.id ||
        targetAcc.assigned_facility_id !== callerAcc.assigned_facility_id ||
        !['nurse', 'lab', 'pharm', 'asst'].includes(targetAcc.role)
      ) {
        return jsonResponse(req, { error: 'Forbidden outside assigned facility staff scope.' }, 403);
      }
    }

    let authUserId = targetAcc.auth_user_id || null;
    const authEmail = (
      targetAcc.auth_login_email ||
      targetAcc.contact_email ||
      `${(targetAcc.username || targetAcc.id).toLowerCase()}@staff.makset.ng`
    )
      .trim()
      .toLowerCase();

    if (authUserId) {
      const { error: updAuthErr } = await adminClient.auth.admin.updateUserById(authUserId, {
        password: cleanPassword,
        email_confirm: true,
        ban_duration: 'none',
      });
      if (updAuthErr) {
        return jsonResponse(
          req,
          { error: `Unable to reset password in Supabase Auth: ${updAuthErr.message}` },
          400
        );
      }
    } else {
      const { data: createdAuth, error: createErr } = await adminClient.auth.admin.createUser({
        email: authEmail,
        password: cleanPassword,
        email_confirm: true,
        user_metadata: {
          makset_account_id: targetAcc.id,
          staff_code: targetAcc.staff_code || targetAcc.id,
          onboarding_role: targetAcc.role,
          assigned_facility_id: targetAcc.assigned_facility_id,
          full_name: targetAcc.full_name,
        },
      });
      if (createErr || !createdAuth?.user) {
        return jsonResponse(
          req,
          { error: createErr?.message || 'Unable to provision auth user for password reset.' },
          400
        );
      }
      authUserId = createdAuth.user.id;
    }

    const nowIso = new Date().toISOString();
    const { error: dbErr } = await adminClient
      .from('user_accounts')
      .update({
        auth_user_id: authUserId,
        auth_login_email: authEmail,
        must_change_password: true,
        password_updated_at: nowIso,
      })
      .eq('id', targetAcc.id);

    if (dbErr) {
      return jsonResponse(req, { error: dbErr.message }, 400);
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetAcc.assigned_facility_id,
      action_type: 'ADMIN_RESET_PASSWORD',
      entity_table: 'user_accounts',
      entity_id: targetAcc.id,
      summary: `${callerAcc.full_name} issued a temporary password reset for ${targetAcc.full_name} (password change required on next sign-in)`,
    });

    return jsonResponse(req, {
      ok: true,
      accountId: targetAcc.id,
      authUserId,
      authLoginEmail: authEmail,
      mustChangePassword: true,
      passwordUpdatedAt: nowIso,
    });
  }

  if (payload.action === 'provision') {
    const targetRole = payload.role || 'nurse';
    const targetFacilityId = isSupreme
      ? payload.assignedFacilityId ?? null
      : callerAcc.assigned_facility_id;

    if (!isSupreme && !targetFacilityId) {
      return jsonResponse(
        req,
        { error: 'Your account is not assigned to an active healthcare facility.' },
        400
      );
    }

    if (!isSupreme && !['nurse', 'lab', 'pharm', 'asst'].includes(targetRole)) {
      return jsonResponse(
        req,
        { error: 'Facility managers may only provision clinical facility staff' },
        403
      );
    }

    const cleanUsername = (payload.username || '').trim();
    const cleanFullName = (payload.fullName || '').trim();
    const cleanStaffCode = (payload.staffCode || payload.accountId).trim();

    if (!cleanUsername || !cleanFullName) {
      return jsonResponse(req, { error: 'username and fullName are required' }, 400);
    }

    const authLoginEmail = buildCanonicalEmail(payload);
    const shouldInvite = Boolean(payload.sendInvite);

    if (shouldInvite && !isValidRealEmail(authLoginEmail)) {
      return jsonResponse(
        req,
        { error: 'A valid staff email address is required to send an invitation.' },
        400
      );
    }

    // 1. Validate user_accounts uniqueness & identity BEFORE creating facilities or sending any email
    const escapedUsername = cleanUsername.replace(/([%_\\])/g, '\\$1');
    const escapedStaffCode = cleanStaffCode.replace(/([%_\\])/g, '\\$1');
    const escapedAuthEmail = authLoginEmail.replace(/([%_\\])/g, '\\$1');

    const [
      { data: existingAcc, error: existingAccErr },
      { data: authEmailConflict },
      { data: contactEmailConflict },
      { data: usernameConflict },
      { data: staffCodeConflict },
    ] = await Promise.all([
      adminClient
        .from('user_accounts')
        .select(
          'id, auth_user_id, assigned_facility_id, auth_login_email, contact_email, invitation_status, invited_at, onboarding_completed_at, password_updated_at, must_change_password'
        )
        .eq('id', payload.accountId)
        .maybeSingle(),
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('auth_login_email', escapedAuthEmail)
        .is('deleted_at', null)
        .neq('id', payload.accountId)
        .limit(1)
        .maybeSingle(),
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('contact_email', escapedAuthEmail)
        .is('deleted_at', null)
        .neq('id', payload.accountId)
        .limit(1)
        .maybeSingle(),
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('username', escapedUsername)
        .is('deleted_at', null)
        .neq('id', payload.accountId)
        .limit(1)
        .maybeSingle(),
      adminClient
        .from('user_accounts')
        .select('id')
        .ilike('staff_code', escapedStaffCode)
        .is('deleted_at', null)
        .neq('id', payload.accountId)
        .limit(1)
        .maybeSingle(),
    ]);

    if (existingAccErr) {
      return jsonResponse(
        req,
        { error: `Unable to verify staff account registry: ${existingAccErr.message}` },
        500
      );
    }

    if (authEmailConflict || contactEmailConflict) {
      return jsonResponse(
        req,
        { error: 'This email address is already assigned to another MaKSET account.' },
        409
      );
    }

    if (usernameConflict) {
      return jsonResponse(
        req,
        { error: `Username "@${cleanUsername}" is already in use by another MaKSET account.` },
        409
      );
    }

    if (staffCodeConflict) {
      return jsonResponse(
        req,
        { error: `Staff ID "${cleanStaffCode}" is already assigned to another MaKSET account.` },
        409
      );
    }

    if (existingAcc) {
      if (
        existingAcc.assigned_facility_id &&
        targetFacilityId &&
        existingAcc.assigned_facility_id !== targetFacilityId
      ) {
        return jsonResponse(
          req,
          { error: `Staff ID "${payload.accountId}" already belongs to another facility.` },
          409
        );
      }
      const existingEmails = [
        existingAcc.auth_login_email?.trim().toLowerCase(),
        existingAcc.contact_email?.trim().toLowerCase(),
      ].filter(Boolean);
      if (
        (existingAcc.onboarding_completed_at || existingAcc.auth_user_id) &&
        existingEmails.length > 0 &&
        !existingEmails.includes(authLoginEmail)
      ) {
        return jsonResponse(
          req,
          { error: `Staff ID "${payload.accountId}" is already bound to a different email address.` },
          409
        );
      }
    }

    // 2. Check & save geography/facility records BEFORE sending invite emails
    if (isSupreme && payload.stateRecord) {
      const { data: stateRow } = await adminClient
        .from('states')
        .select('id')
        .eq('id', payload.stateRecord.id)
        .maybeSingle();
      if (!stateRow) {
        const { error: stateErr } = await adminClient.from('states').upsert(
          {
            id: payload.stateRecord.id,
            name: payload.stateRecord.name,
            code: payload.stateRecord.code,
            zone: payload.stateRecord.zone,
          },
          { onConflict: 'id' }
        );
        if (stateErr) {
          return jsonResponse(
            req,
            { error: `Unable to save State record in Supabase: ${stateErr.message}` },
            400
          );
        }
      }
    }

    if (isSupreme && payload.lgaRecord) {
      const { data: lgaRow } = await adminClient
        .from('lgas')
        .select('id')
        .eq('id', payload.lgaRecord.id)
        .maybeSingle();
      if (!lgaRow) {
        const { error: lgaErr } = await adminClient.from('lgas').upsert(
          {
            id: payload.lgaRecord.id,
            state_id: payload.lgaRecord.stateId,
            name: payload.lgaRecord.name,
            code: payload.lgaRecord.code,
          },
          { onConflict: 'id' }
        );
        if (lgaErr) {
          return jsonResponse(
            req,
            { error: `Unable to save LGA record in Supabase: ${lgaErr.message}` },
            400
          );
        }
      }
    }

    if (isSupreme && payload.facilityRecord) {
      const cleanFacCode = payload.facilityRecord.code.trim();
      const { data: facCodeConflict } = await adminClient
        .from('facilities')
        .select('id, name')
        .eq('code', cleanFacCode)
        .is('deleted_at', null)
        .neq('id', payload.facilityRecord.id)
        .limit(1)
        .maybeSingle();

      if (facCodeConflict) {
        return jsonResponse(
          req,
          {
            error: `Facility code "${cleanFacCode}" is already used by "${facCodeConflict.name}". Enter a unique Facility Identification Code.`,
          },
          409
        );
      }

      const { error: facUpsertErr } = await adminClient.from('facilities').upsert(
        {
          id: payload.facilityRecord.id,
          code: cleanFacCode,
          name: payload.facilityRecord.name,
          type: payload.facilityRecord.type,
          custom_type_label: payload.facilityRecord.customTypeLabel || null,
          state_id: payload.facilityRecord.stateId,
          state_name: payload.facilityRecord.stateName,
          lga_id: payload.facilityRecord.lgaId,
          lga_name: payload.facilityRecord.lgaName,
          ward: payload.facilityRecord.ward,
          address: payload.facilityRecord.address,
          status: payload.facilityRecord.status || 'Active',
          admin_name: payload.facilityRecord.adminName || null,
          admin_email: payload.facilityRecord.adminEmail || null,
          is_sample: false,
        },
        { onConflict: 'id' }
      );
      if (facUpsertErr) {
        return jsonResponse(
          req,
          { error: `Unable to save facility in Supabase: ${facUpsertErr.message}` },
          400
        );
      }
    }

    // Resolve state/lga/facility name consistently for assigned facility staff
    let resolvedStateId = payload.assignedStateId || null;
    let resolvedLgaId = payload.assignedLgaId || null;
    let resolvedFacilityName = payload.facilityName || '';

    if (targetFacilityId && (!resolvedStateId || !resolvedLgaId || !resolvedFacilityName)) {
      const { data: facMeta } = await adminClient
        .from('facilities')
        .select('name, state_id, lga_id')
        .eq('id', targetFacilityId)
        .is('deleted_at', null)
        .maybeSingle();
      if (facMeta) {
        resolvedStateId = resolvedStateId || facMeta.state_id || callerAcc.assigned_state_id || null;
        resolvedLgaId = resolvedLgaId || facMeta.lga_id || callerAcc.assigned_lga_id || null;
        resolvedFacilityName = resolvedFacilityName || facMeta.name || '';
      }
    }
    if (!isSupreme) {
      resolvedStateId = resolvedStateId || callerAcc.assigned_state_id || null;
      resolvedLgaId = resolvedLgaId || callerAcc.assigned_lga_id || null;
    }

    let authUserId = existingAcc?.auth_user_id || null;
    let createdNewAuthUserId: string | null = null;
    let invitationStatus = existingAcc?.invitation_status || 'not_sent';
    let invitedAt = existingAcc?.invited_at || null;
    let mustChangePassword = existingAcc?.must_change_password ?? false;

    const rollbackCreatedAuthUser = async () => {
      if (!createdNewAuthUserId) return;
      try {
        await adminClient.auth.admin.deleteUser(createdNewAuthUserId);
      } catch {
        // Best-effort cleanup to avoid orphaned auth.users records
      }
      createdNewAuthUserId = null;
    };

    const findAuthUserByEmail = async (emailToFind: string) => {
      let page = 1;
      const perPage = 200;
      while (page <= 10) {
        const { data: listData, error: listErr } = await adminClient.auth.admin.listUsers({
          page,
          perPage,
        });
        if (listErr || !listData?.users?.length) break;
        const found = listData.users.find(
          (u) => (u.email || '').trim().toLowerCase() === emailToFind
        );
        if (found) return found;
        if (listData.users.length < perPage) break;
        page += 1;
      }
      return null;
    };

    if (shouldInvite && !existingAcc?.onboarding_completed_at) {
      const redirectTo = resolveSafeInviteRedirect(req, payload.inviteRedirectTo);
      const inviteMetadata = {
        makset_account_id: payload.accountId,
        staff_code: cleanStaffCode,
        onboarding_role: targetRole,
        assigned_facility_id: targetFacilityId,
        full_name: cleanFullName,
      };

      // Invite sends an email with NO password included, securely tagged to this exact account
      let reusedExistingAuthUser = false;
      let { data: invitedData, error: inviteErr } =
        await adminClient.auth.admin.inviteUserByEmail(authLoginEmail, {
          redirectTo,
          data: inviteMetadata,
        });

      // Recover cleanly if a previous failed attempt left an orphaned auth.users row not linked to any user_accounts row
      if (
        inviteErr &&
        (inviteErr.message || '').toLowerCase().includes('already been registered')
      ) {
        const orphanedAuthUser = await findAuthUserByEmail(authLoginEmail);
        if (orphanedAuthUser) {
          const { data: linkedAcc } = await adminClient
            .from('user_accounts')
            .select('id, role')
            .eq('auth_user_id', orphanedAuthUser.id)
            .is('deleted_at', null)
            .maybeSingle();

          if (!linkedAcc) {
            await adminClient.auth.admin.deleteUser(orphanedAuthUser.id);
            const retryRes = await adminClient.auth.admin.inviteUserByEmail(authLoginEmail, {
              redirectTo,
              data: inviteMetadata,
            });
            invitedData = retryRes.data;
            inviteErr = retryRes.error;
          } else if (linkedAcc.id === payload.accountId) {
            await adminClient.auth.admin.updateUserById(orphanedAuthUser.id, {
              user_metadata: inviteMetadata,
            });
            reusedExistingAuthUser = true;
            invitedData = { user: orphanedAuthUser };
            inviteErr = null;
          }
        }
      }

      if (inviteErr || !invitedData?.user) {
        return jsonResponse(
          req,
          { error: formatInviteErrorMessage(inviteErr?.message) },
          400
        );
      }

      if (authUserId && authUserId !== invitedData.user.id) {
        return jsonResponse(
          req,
          { error: 'Invitation email belongs to a different authentication identity.' },
          409
        );
      }

      if (!authUserId && !reusedExistingAuthUser) {
        createdNewAuthUserId = invitedData.user.id;
      }

      authUserId = invitedData.user.id;
      invitationStatus = 'invited';
      invitedAt = new Date().toISOString();
      mustChangePassword = true;

      // For OC-enrolled facility staff who receive an initial/default password,
      // apply the initial password on the Auth user (never emailed).
      if (payload.password && payload.password.trim().length >= 6) {
        const { error: passErr } = await adminClient.auth.admin.updateUserById(authUserId, {
          password: payload.password.trim(),
        });
        if (passErr) {
          await rollbackCreatedAuthUser();
          return jsonResponse(
            req,
            { error: passErr.message || 'Unable to assign initial password for invited staff.' },
            400
          );
        }
      }
    } else if (!authUserId) {
      if (!payload.password || payload.password.length < 6) {
        return jsonResponse(
          req,
          { error: 'Initial password (at least 6 characters) is required for Auth creation' },
          400
        );
      }
      const { data: createdAuth, error: createErr } = await adminClient.auth.admin.createUser({
        email: authLoginEmail,
        password: payload.password,
        email_confirm: true,
        user_metadata: {
          makset_account_id: payload.accountId,
          staff_code: cleanStaffCode,
          full_name: cleanFullName,
        },
      });

      if (createErr || !createdAuth?.user) {
        return jsonResponse(
          req,
          { error: createErr?.message || 'Unable to create Supabase Auth user' },
          400
        );
      }
      authUserId = createdAuth.user.id;
      createdNewAuthUserId = createdAuth.user.id;
    }

    const perms = payload.permissions || {};
    const { error: upsertErr } = await adminClient.from('user_accounts').upsert(
      {
        id: payload.accountId,
        auth_user_id: authUserId,
        staff_code: cleanStaffCode,
        username: cleanUsername,
        full_name: cleanFullName,
        contact_email: payload.contactEmail || null,
        auth_login_email: authLoginEmail,
        role: targetRole,
        status: payload.status || 'Active',
        assigned_state_id: resolvedStateId,
        assigned_lga_id: resolvedLgaId,
        assigned_facility_id: targetFacilityId,
        facility_name: resolvedFacilityName,
        perm_patients: Boolean(perms.patients),
        perm_clinical_encounters: Boolean(perms.clinicalEncounters),
        perm_laboratory: Boolean(perms.laboratory),
        perm_pharmacy: Boolean(perms.pharmacy),
        perm_referrals: Boolean(perms.referrals),
        perm_reports_dashboards: Boolean(perms.reportsDashboards),
        perm_manage_staff: Boolean(perms.manageStaff),
        invitation_status: invitationStatus,
        invited_at: invitedAt,
        must_change_password: mustChangePassword,
      },
      { onConflict: 'id' }
    );

    if (upsertErr) {
      await rollbackCreatedAuthUser();
      return jsonResponse(req, { error: upsertErr.message }, 400);
    }

    await adminClient.from('audit_logs').insert({
      id: crypto.randomUUID(),
      actor_id: callerAcc.id,
      actor_name: callerAcc.full_name,
      facility_id: targetFacilityId,
      action_type: shouldInvite ? 'INVITE_SUPABASE_AUTH_STAFF' : 'PROVISION_SUPABASE_AUTH_STAFF',
      entity_table: 'user_accounts',
      entity_id: payload.accountId,
      summary: shouldInvite
        ? `${callerAcc.full_name} sent onboarding invitation for ${cleanFullName} (${targetRole})`
        : `${callerAcc.full_name} provisioned Supabase Auth account for ${cleanFullName}`,
    });

    return jsonResponse(req, {
      ok: true,
      accountId: payload.accountId,
      authUserId,
      authLoginEmail,
      invitationStatus,
      invitedAt,
      mustChangePassword,
    });
  }

  return jsonResponse(req, { error: 'Unsupported action' }, 400);
  } catch (err) {
    console.error(
      'provision-staff-auth unhandled error:',
      err instanceof Error ? err.message : 'unknown'
    );
    return jsonResponse(
      req,
      {
        error:
          'Unable to complete the staff account request right now. Please try again in a moment.',
      },
      500
    );
  }
});
