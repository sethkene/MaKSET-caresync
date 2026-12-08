import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const DEVICE_ID_KEY = 'makset_device_fingerprint_v1';

export type SupportedPlatform = 'android' | 'ios' | 'web';
export type StorageProtectionMode =
  | 'android-keystore'
  | 'ios-keychain'
  | 'os-sandbox'
  | 'web-indexeddb'
  | 'web-memory';

export interface DatabaseEncryptionConfig {
  encrypted: boolean;
  mode: 'no-encryption' | 'secret';
  protectionMode: StorageProtectionMode;
}

export interface PlatformKeyProvider {
  getPlatform(): SupportedPlatform;
  getOrCreateDeviceFingerprint(): Promise<string>;
  getDatabaseEncryptionConfig(): Promise<DatabaseEncryptionConfig>;
  deriveVerifierHash(secret: string, salt?: string): Promise<string>;
  verifySecret(secret: string, storedHash: string): Promise<boolean>;
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function pbkdf2Hex(secret: string, saltHex: string, iterations: number): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const saltBytes = hexToBytes(saltHex);
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes.buffer as ArrayBuffer,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return bytesToHex(new Uint8Array(bits));
  }

  // Fallback non-WebCrypto deterministic mixing for constrained test environments
  let acc = 0x811c9dc5;
  const input = `${saltHex}:${secret}:${iterations}`;
  for (let i = 0; i < input.length; i += 1) {
    acc ^= input.charCodeAt(i);
    acc = Math.imul(acc, 0x01000193);
  }
  return (acc >>> 0).toString(16).padStart(64, '0');
}

class DefaultPlatformKeyProvider implements PlatformKeyProvider {
  private cachedDeviceId: string | null = null;

  getPlatform(): SupportedPlatform {
    const p = Capacitor.getPlatform();
    if (p === 'android' || p === 'ios') return p;
    return 'web';
  }

  async getOrCreateDeviceFingerprint(): Promise<string> {
    if (this.cachedDeviceId) return this.cachedDeviceId;

    if (Capacitor.isNativePlatform()) {
      try {
        const { value } = await Preferences.get({ key: DEVICE_ID_KEY });
        if (value) {
          this.cachedDeviceId = value;
          return value;
        }
        const created = generateUuid();
        await Preferences.set({ key: DEVICE_ID_KEY, value: created });
        this.cachedDeviceId = created;
        return created;
      } catch {
        // Fall through to localStorage / in-memory UUID
      }
    }

    try {
      const existing = window.localStorage.getItem(DEVICE_ID_KEY);
      if (existing) {
        this.cachedDeviceId = existing;
        return existing;
      }
      const created = generateUuid();
      window.localStorage.setItem(DEVICE_ID_KEY, created);
      this.cachedDeviceId = created;
      return created;
    } catch {
      const created = generateUuid();
      this.cachedDeviceId = created;
      return created;
    }
  }

  /**
   * Stage 1 uses OS-sandboxed SQLite across Android/iOS and IndexedDB-persisted WASM SQLite on Web.
   * This abstraction cleanly accepts Android Keystore / iOS Keychain SQLCipher secrets in hardening stages
   * without making Android Keystore a hard dependency on iOS or browser testing.
   */
  async getDatabaseEncryptionConfig(): Promise<DatabaseEncryptionConfig> {
    const platform = this.getPlatform();
    if (platform === 'web') {
      return {
        encrypted: false,
        mode: 'no-encryption',
        protectionMode: 'web-indexeddb',
      };
    }
    return {
      encrypted: false,
      mode: 'no-encryption',
      protectionMode: 'os-sandbox',
    };
  }

  async deriveVerifierHash(secret: string, providedSaltHex?: string): Promise<string> {
    const iterations = 100000;
    let saltHex = providedSaltHex;
    if (!saltHex) {
      const saltBytes = new Uint8Array(16);
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        crypto.getRandomValues(saltBytes);
      } else {
        for (let i = 0; i < saltBytes.length; i += 1) {
          saltBytes[i] = Math.floor(Math.random() * 256);
        }
      }
      saltHex = bytesToHex(saltBytes);
    }
    const derivedHex = await pbkdf2Hex(secret, saltHex, iterations);
    return `pbkdf2-sha256$${iterations}$${saltHex}$${derivedHex}`;
  }

  async verifySecret(secret: string, storedHash: string): Promise<boolean> {
    const parts = storedHash.split('$');
    if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') {
      return false;
    }
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1 || !saltHex || !expectedHex) {
      return false;
    }
    const computedHex = await pbkdf2Hex(secret, saltHex, iterations);
    return constantTimeEqual(computedHex, expectedHex);
  }
}

export const platformKeyProvider: PlatformKeyProvider = new DefaultPlatformKeyProvider();
