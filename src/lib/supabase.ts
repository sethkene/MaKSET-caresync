/// <reference types="vite/client" />
import { createClient, type SupabaseClient, type SupabaseClientOptions } from '@supabase/supabase-js';

declare global {
  interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL?: string;
    readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  }
}

export interface SupabaseHealthResult {
  ok: boolean;
  status: number | null;
  statusText: string;
  endpoint: string;
  serviceName?: string;
  version?: string;
  error?: string;
}

const rawSupabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const rawSupabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

const supabaseUrl = typeof rawSupabaseUrl === 'string' ? rawSupabaseUrl.trim().replace(/\/+$/, '') : '';
const supabasePublishableKey =
  typeof rawSupabasePublishableKey === 'string' ? rawSupabasePublishableKey.trim() : '';

export const isSupabaseConfigured: boolean = Boolean(supabaseUrl && supabasePublishableKey);

const clientOptions: SupabaseClientOptions<'public'> = {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
};

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, clientOptions)
  : null;

export function getSupabaseClient(): SupabaseClient {
  if (!supabase) {
    throw new Error(
      'Supabase client is not initialized. Ensure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY are configured.'
    );
  }
  return supabase;
}

export function createEphemeralSupabaseClient(): SupabaseClient | null {
  if (!isSupabaseConfigured) return null;
  return createClient(supabaseUrl, supabasePublishableKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

export async function checkSupabaseHealth(): Promise<SupabaseHealthResult> {
  if (!isSupabaseConfigured) {
    return {
      ok: false,
      status: null,
      statusText: 'Not Configured',
      endpoint: '/auth/v1/health',
      error: 'Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY.',
    };
  }

  const endpoint = '/auth/v1/health';
  try {
    const response = await fetch(`${supabaseUrl}${endpoint}`, {
      method: 'GET',
      headers: {
        apikey: supabasePublishableKey,
      },
    });

    let serviceName: string | undefined;
    let version: string | undefined;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await response.json()) as { name?: string; version?: string };
      serviceName = data.name;
      version = data.version;
    }

    return {
      ok: response.ok,
      status: response.status,
      statusText: response.statusText,
      endpoint,
      serviceName,
      version,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      statusText: 'Network Error',
      endpoint,
      error: err instanceof Error ? err.message : 'Unable to reach Supabase health endpoint.',
    };
  }
}
