import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.57.4';

interface ProtectNinPayload {
  action: 'lookup' | 'protect_and_save';
  nin?: string;
  patientId?: string;
  excludePatientId?: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function normalizeNin(raw?: string): string {
  return (raw || '').replace(/[\s-]+/g, '').trim();
}

function isValidNin(clean: string): boolean {
  return /^\d{11}$/.test(clean);
}

function maskNin(clean: string): string {
  return `*******${clean.slice(-4)}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function decodeHexIfExact(raw: string, expectedBytes: number): Uint8Array | null {
  if (!/^[0-9a-f]+$/i.test(raw) || raw.length !== expectedBytes * 2) {
    return null;
  }
  const out = new Uint8Array(expectedBytes);
  for (let i = 0; i < expectedBytes; i++) {
    out[i] = parseInt(raw.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function derive32ByteKeyMaterial(secret: string, domain: string): Promise<Uint8Array> {
  const exactHex = decodeHexIfExact(secret, 32);
  if (exactHex) return exactHex;
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`${domain}:${secret}`)
  );
  return new Uint8Array(digest);
}

async function computeKeyedBlindHash(
  cleanNin: string,
  hmacSecret: string
): Promise<string> {
  const keyBytes = await derive32ByteKeyMaterial(hmacSecret, 'makset-nin-hmac-v1');
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const data = new TextEncoder().encode(`makset:nin:v1:${cleanNin}`);
  const sig = await crypto.subtle.sign('HMAC', hmacKey, data);
  return `hmacv1:${toHex(new Uint8Array(sig))}`;
}

async function encryptNinAesGcm(
  cleanNin: string,
  patientId: string,
  encSecret: string
): Promise<string> {
  const keyBytes = await derive32ByteKeyMaterial(encSecret, 'makset-nin-enc-v1');
  const aesKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const ciphertextBuf = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: encoder.encode(`makset:patient:${patientId}`),
    },
    aesKey,
    encoder.encode(cleanNin)
  );
  return `v1:${toBase64(iv)}:${toBase64(new Uint8Array(ciphertextBuf))}`;
}

async function findConflictByBlindHash(
  adminClient: ReturnType<typeof createClient>,
  blindHash: string,
  excludePatientId?: string | null
) {
  const { data: sensRows, error: sensErr } = await adminClient
    .from('patient_sensitive_identifiers')
    .select('patient_id, nin_masked')
    .eq('nin_blind_hash', blindHash)
    .limit(10);

  if (sensErr) {
    throw sensErr;
  }

  const candidateIds = (sensRows || [])
    .map((r) => String(r.patient_id))
    .filter((id) => !excludePatientId || id !== excludePatientId);

  if (candidateIds.length === 0) {
    return null;
  }

  const { data: patients, error: patErr } = await adminClient
    .from('patients')
    .select(
      'id, short_id, short_id_status, full_name, sex, age_label, origin_facility_id, created_at'
    )
    .in('id', candidateIds)
    .is('deleted_at', null)
    .order('created_at', { ascending: true })
    .limit(1);

  if (patErr) {
    throw patErr;
  }

  const matched = patients?.[0];
  if (!matched) {
    return null;
  }

  let originFacilityName = 'Registered MaKSET Facility';
  if (matched.origin_facility_id) {
    const { data: fac } = await adminClient
      .from('facilities')
      .select('name')
      .eq('id', matched.origin_facility_id)
      .maybeSingle();
    if (fac?.name) {
      originFacilityName = String(fac.name);
    }
  }

  const matchingSens = (sensRows || []).find(
    (r) => String(r.patient_id) === String(matched.id)
  );

  return {
    id: String(matched.id),
    shortId: String(matched.short_id),
    shortIdStatus: String(matched.short_id_status || 'confirmed'),
    fullName: String(matched.full_name),
    sex: String(matched.sex),
    ageLabel: String(matched.age_label),
    originFacilityId: matched.origin_facility_id
      ? String(matched.origin_facility_id)
      : null,
    originFacilityName,
    ninMasked: matchingSens?.nin_masked ? String(matchingSens.nin_masked) : null,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: buildCorsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return jsonResponse(req, { ok: false, error: 'Method not allowed.' }, 405);
  }

  try {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() || '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() || '';
  const hmacSecret = Deno.env.get('MAKSET_NIN_HMAC_KEY')?.trim() || '';
  const encSecret = Deno.env.get('MAKSET_NIN_ENC_KEY')?.trim() || '';

  if (!supabaseUrl || !serviceRoleKey) {
    return jsonResponse(
      req,
      { ok: false, error: 'Supabase service credentials are not configured.' },
      500
    );
  }

  if (hmacSecret.length < 32 || encSecret.length < 32) {
    return jsonResponse(
      req,
      {
        ok: false,
        code: 'NIN_VAULT_NOT_CONFIGURED',
        error:
          'Server NIN protection keys (MAKSET_NIN_HMAC_KEY and MAKSET_NIN_ENC_KEY, >= 32 characters each) are not configured in Supabase Edge Function Secrets.',
      },
      503
    );
  }

  const authHeader = req.headers.get('Authorization') || '';
  const jwt = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) {
    return jsonResponse(
      req,
      { ok: false, error: 'Authentication token required.' },
      401
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  // 1. Verify Supabase Auth JWT
  const { data: authData, error: authErr } = await adminClient.auth.getUser(jwt);
  if (authErr || !authData?.user?.id) {
    return jsonResponse(
      req,
      { ok: false, error: 'Invalid or expired authentication session.' },
      401
    );
  }

  // 2. Verify active clinical staff account + active assigned facility + perm_patients
  const { data: actor, error: actorErr } = await adminClient
    .from('user_accounts')
    .select(
      'id, full_name, role, status, assigned_facility_id, perm_patients, deleted_at'
    )
    .eq('auth_user_id', authData.user.id)
    .is('deleted_at', null)
    .maybeSingle();

  if (actorErr || !actor) {
    return jsonResponse(
      req,
      { ok: false, error: 'No active MaKSET staff account linked to this session.' },
      403
    );
  }

  const isClinicalRole = ['oc', 'nurse', 'lab', 'pharm', 'asst'].includes(
    String(actor.role)
  );
  if (
    actor.status !== 'Active' ||
    !isClinicalRole ||
    !actor.perm_patients ||
    !actor.assigned_facility_id
  ) {
    return jsonResponse(
      req,
      {
        ok: false,
        error:
          'Active clinical staff account with patient registration permission is required.',
      },
      403
    );
  }

  const { data: actorFacility } = await adminClient
    .from('facilities')
    .select('id, status, deleted_at')
    .eq('id', actor.assigned_facility_id)
    .is('deleted_at', null)
    .maybeSingle();

  if (!actorFacility || actorFacility.status !== 'Active') {
    return jsonResponse(
      req,
      { ok: false, error: 'Assigned healthcare facility is not active.' },
      403
    );
  }

  // 3. Parse and validate request body
  let payload: ProtectNinPayload;
  try {
    payload = (await req.json()) as ProtectNinPayload;
  } catch {
    return jsonResponse(req, { ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const cleanNin = normalizeNin(payload.nin);
  if (!isValidNin(cleanNin)) {
    return jsonResponse(
      req,
      { ok: false, error: 'A valid 11-digit NIN is required.' },
      400
    );
  }

  const blindHash = await computeKeyedBlindHash(cleanNin, hmacSecret);

    if (payload.action === 'lookup') {
      const excludeId = payload.excludePatientId?.trim() || null;
      if (excludeId && !UUID_REGEX.test(excludeId)) {
        return jsonResponse(
          req,
          { ok: false, error: 'Invalid excludePatientId UUID.' },
          400
        );
      }

      const match = await findConflictByBlindHash(adminClient, blindHash, excludeId);
      return jsonResponse(req, {
        ok: true,
        conflict: Boolean(match),
        match,
      });
    }

    if (payload.action === 'protect_and_save') {
      const patientId = payload.patientId?.trim() || '';
      if (!UUID_REGEX.test(patientId)) {
        return jsonResponse(
          req,
          { ok: false, error: 'A valid patientId UUID is required.' },
          400
        );
      }

      const { data: targetPatient, error: patErr } = await adminClient
        .from('patients')
        .select('id')
        .eq('id', patientId)
        .is('deleted_at', null)
        .maybeSingle();

      if (patErr || !targetPatient) {
        return jsonResponse(
          req,
          { ok: false, code: 'P0002', error: 'Target patient record not found.' },
          404
        );
      }

      // Check cross-facility keyed blind-index uniqueness before vaulting
      const conflictMatch = await findConflictByBlindHash(
        adminClient,
        blindHash,
        patientId
      );
      if (conflictMatch) {
        return jsonResponse(
          req,
          {
            ok: false,
            code: '23505',
            conflict: true,
            error: 'This NIN is already associated with another MaKSET patient.',
            match: conflictMatch,
          },
          409
        );
      }

      const ninMasked = maskNin(cleanNin);
      const ninCiphertext = await encryptNinAesGcm(cleanNin, patientId, encSecret);
      const nowIso = new Date().toISOString();

      const { error: upsertErr } = await adminClient
        .from('patient_sensitive_identifiers')
        .upsert(
          {
            patient_id: patientId,
            nin_masked: ninMasked,
            nin_ciphertext: ninCiphertext,
            nin_blind_hash: blindHash,
            nin_updated_at: nowIso,
            nin_updated_by_id: String(actor.id),
            nin_updated_by_name: String(actor.full_name || 'Clinical Staff'),
            updated_at: nowIso,
          },
          { onConflict: 'patient_id' }
        );

      if (upsertErr) {
        if (upsertErr.code === '23505') {
          const retryMatch = await findConflictByBlindHash(
            adminClient,
            blindHash,
            patientId
          );
          return jsonResponse(
            req,
            {
              ok: false,
              code: '23505',
              conflict: true,
              error: 'This NIN is already associated with another MaKSET patient.',
              match: retryMatch,
            },
            409
          );
        }
        throw upsertErr;
      }

      await adminClient.from('audit_logs').insert({
        id: crypto.randomUUID(),
        actor_id: String(actor.id),
        actor_name: String(actor.full_name || 'Clinical Staff'),
        facility_id: String(actor.assigned_facility_id),
        action_type: 'PROTECT_AND_VAULT_PATIENT_NIN',
        entity_table: 'patient_sensitive_identifiers',
        entity_id: patientId,
        summary: `${actor.full_name || actor.id} encrypted and vaulted NIN (${ninMasked}) for patient ${patientId}`,
        metadata_json: {
          patient_id: patientId,
          nin_masked: ninMasked,
          vault_version: 'v1',
        },
      });

      return jsonResponse(req, {
        ok: true,
        patientId,
        ninMasked,
        vaulted: true,
      });
    }

    return jsonResponse(
      req,
      { ok: false, error: 'Unsupported action. Use lookup or protect_and_save.' },
      400
    );
  } catch (err) {
    console.error('protect-patient-nin error:', err instanceof Error ? err.message : 'unknown');
    return jsonResponse(
      req,
      {
        ok: false,
        error: 'Unable to process protected NIN request right now. Please try again.',
      },
      500
    );
  }
});
