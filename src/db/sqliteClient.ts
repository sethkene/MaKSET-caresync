import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type capSQLiteChanges,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import initSqlJs, { type SqlJsDatabase } from 'sql.js';
import { runSqliteMigrations, type MigrationExecutionReport } from './migrator';
import { platformKeyProvider, type StorageProtectionMode } from './platformKeyProvider';

export const MAKSET_SQLITE_DB_NAME = 'makset_local_db';
export const MAKSET_SQLITE_VERSION = 2;

const WEB_IDB_NAME = 'makset_sqlite_web_store';
const WEB_IDB_STORE = 'databases';
const WEB_IDB_KEY = `${MAKSET_SQLITE_DB_NAME}.db`;
const FALLBACK_SESSION_SNAPSHOT_KEY = 'makset_sqlite_session_snapshot_v1';

export interface SqliteDbExecutor {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<capSQLiteChanges>;
  execute(statements: string): Promise<capSQLiteChanges>;
}

export interface SqliteDiagnostics {
  databaseName: string;
  platform: 'android' | 'ios' | 'web';
  protectionMode: StorageProtectionMode;
  schemaVersion: number;
  appliedMigrations: number[];
  foreignKeyViolations: number;
  tableCount: number;
}

function normalizeSqlParams(params: unknown[] = []): unknown[] {
  return params.map((value) => {
    if (value === undefined) return null;
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  });
}

function encodeBytesBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function decodeBytesBase64(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openWebIdb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window) || !window.indexedDB) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) return;
      settled = true;
      resolve(db);
    };

    const timer = window.setTimeout(() => finish(null), 1500);

    try {
      const req = window.indexedDB.open(WEB_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(WEB_IDB_STORE)) {
            db.createObjectStore(WEB_IDB_STORE);
          }
        } catch {
          // Handled via onerror / fallback
        }
      };
      req.onsuccess = () => {
        window.clearTimeout(timer);
        finish(req.result);
      };
      req.onerror = () => {
        window.clearTimeout(timer);
        finish(null);
      };
      req.onblocked = () => {
        window.clearTimeout(timer);
        finish(null);
      };
    } catch {
      window.clearTimeout(timer);
      finish(null);
    }
  });
}

async function readWebIdbSnapshot(): Promise<{
  available: boolean;
  bytes: Uint8Array | null;
}> {
  const idb = await openWebIdb();
  if (!idb) {
    return { available: false, bytes: null };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { available: boolean; bytes: Uint8Array | null }) => {
      if (settled) return;
      settled = true;
      try {
        idb.close();
      } catch {
        // Ignore close errors
      }
      resolve(result);
    };

    try {
      const tx = idb.transaction(WEB_IDB_STORE, 'readonly');
      const store = tx.objectStore(WEB_IDB_STORE);
      const getReq = store.get(WEB_IDB_KEY);
      getReq.onsuccess = () => {
        const raw = getReq.result;
        if (raw instanceof Uint8Array && raw.byteLength > 0) {
          finish({ available: true, bytes: raw });
        } else if (raw instanceof ArrayBuffer && raw.byteLength > 0) {
          finish({ available: true, bytes: new Uint8Array(raw) });
        } else {
          finish({ available: true, bytes: null });
        }
      };
      getReq.onerror = () => finish({ available: false, bytes: null });
      tx.onabort = () => finish({ available: false, bytes: null });
    } catch {
      finish({ available: false, bytes: null });
    }
  });
}

async function writeWebIdbSnapshot(bytes: Uint8Array): Promise<boolean> {
  const idb = await openWebIdb();
  if (!idb) return false;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      try {
        idb.close();
      } catch {
        // Ignore close errors
      }
      resolve(ok);
    };

    try {
      const tx = idb.transaction(WEB_IDB_STORE, 'readwrite');
      const store = tx.objectStore(WEB_IDB_STORE);
      store.put(bytes, WEB_IDB_KEY);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

function createSqlJsConnectionAdapter(sqlDb: SqlJsDatabase): SQLiteDBConnection {
  let open = true;
  let inTransaction = false;

  const adapter = {
    async isDBOpen() {
      return { result: open };
    },
    async open() {
      open = true;
    },
    async close() {
      open = false;
      sqlDb.close();
    },
    async execute(statements: string, _transaction?: boolean): Promise<capSQLiteChanges> {
      sqlDb.exec(statements);
      return {
        changes: {
          changes: sqlDb.getRowsModified(),
        },
      };
    },
    async run(
      statement: string,
      values?: unknown[],
      _transaction?: boolean
    ): Promise<capSQLiteChanges> {
      const bound = normalizeSqlParams(values);
      const stmt = sqlDb.prepare(statement);
      try {
        if (bound.length > 0) {
          stmt.bind(bound);
        }
        stmt.step();
      } finally {
        stmt.free();
      }
      const changes = sqlDb.getRowsModified();
      let lastId: number | undefined;
      try {
        const res = sqlDb.exec('SELECT last_insert_rowid() AS id;');
        const raw = res[0]?.values?.[0]?.[0];
        if (typeof raw === 'number') {
          lastId = raw;
        }
      } catch {
        // Ignore last_insert_rowid lookup errors
      }
      return {
        changes: {
          changes,
          lastId,
        },
      };
    },
    async query(statement: string, values?: unknown[]) {
      const bound = normalizeSqlParams(values);
      const stmt = sqlDb.prepare(statement);
      try {
        if (bound.length > 0) {
          stmt.bind(bound);
        }
        const rows: Record<string, unknown>[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject());
        }
        return { values: rows };
      } finally {
        stmt.free();
      }
    },
    async beginTransaction() {
      if (!inTransaction) {
        sqlDb.exec('BEGIN TRANSACTION;');
        inTransaction = true;
      }
      return { changes: { changes: 0 } };
    },
    async commitTransaction() {
      if (inTransaction) {
        sqlDb.exec('COMMIT;');
        inTransaction = false;
      }
      return { changes: { changes: 0 } };
    },
    async rollbackTransaction() {
      if (inTransaction) {
        try {
          sqlDb.exec('ROLLBACK;');
        } catch {
          // Ignore rollback failure if SQLite already auto-rolled back
        }
        inTransaction = false;
      }
      return { changes: { changes: 0 } };
    },
    async getTableList() {
      const res = sqlDb.exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC;"
      );
      const names = (res[0]?.values || []).map((row) => String(row[0]));
      return { values: names };
    },
  };

  return adapter as unknown as SQLiteDBConnection;
}

class MaksetSqliteClient implements SqliteDbExecutor {
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private webSqlJsDb: SqlJsDatabase | null = null;
  private initPromise: Promise<SQLiteDBConnection> | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private persistQueue: Promise<void> = Promise.resolve();
  private webIdbAvailable = false;
  private lastMigrationReport: MigrationExecutionReport | null = null;
  private lastProtectionMode: StorageProtectionMode = 'web-indexeddb';

  private isWeb(): boolean {
    return !Capacitor.isNativePlatform();
  }

  private async openNativeCapacitorConnection(): Promise<SQLiteDBConnection> {
    const encryptionCfg = await platformKeyProvider.getDatabaseEncryptionConfig();
    this.lastProtectionMode = encryptionCfg.protectionMode;

    const consistency = await this.sqlite.checkConnectionsConsistency().catch(() => ({
      result: false,
    }));
    const isConn = await this.sqlite
      .isConnection(MAKSET_SQLITE_DB_NAME, false)
      .catch(() => ({ result: false }));

    let connection: SQLiteDBConnection;
    if (consistency.result && isConn.result) {
      connection = await this.sqlite.retrieveConnection(MAKSET_SQLITE_DB_NAME, false);
    } else {
      connection = await this.sqlite.createConnection(
        MAKSET_SQLITE_DB_NAME,
        encryptionCfg.encrypted,
        encryptionCfg.mode,
        MAKSET_SQLITE_VERSION,
        false
      );
    }

    const openCheck = await connection.isDBOpen().catch(() => ({ result: false }));
    if (!openCheck.result) {
      await connection.open();
    }

    return connection;
  }

  private async openWebSqlJsConnection(): Promise<SQLiteDBConnection> {
    const initFn =
      typeof initSqlJs === 'function'
        ? initSqlJs
        : (initSqlJs as unknown as { default?: typeof initSqlJs }).default;
    if (typeof initFn !== 'function') {
      throw new Error('sql.js initializer unavailable.');
    }

    const SQL = await initFn({
      locateFile: (file: string) => `/assets/${file}`,
    });

    const idbResult = await readWebIdbSnapshot();
    this.webIdbAvailable = idbResult.available;
    let initialBytes: Uint8Array | null = idbResult.bytes;

    if (!initialBytes) {
      try {
        const saved = window.sessionStorage.getItem(FALLBACK_SESSION_SNAPSHOT_KEY);
        if (saved) {
          initialBytes = decodeBytesBase64(saved);
        }
      } catch {
        // sessionStorage may be blocked in sandboxed iframes
      }
    }

    let sqlDb: SqlJsDatabase;
    if (initialBytes) {
      try {
        sqlDb = new SQL.Database(initialBytes);
      } catch {
        sqlDb = new SQL.Database();
      }
    } else {
      sqlDb = new SQL.Database();
    }

    this.webSqlJsDb = sqlDb;
    this.lastProtectionMode = this.webIdbAvailable ? 'web-indexeddb' : 'web-memory';

    return createSqlJsConnectionAdapter(sqlDb);
  }

  private persistSessionFallbackSnapshot(exported: Uint8Array): void {
    try {
      if (exported.byteLength <= 2_500_000) {
        window.sessionStorage.setItem(
          FALLBACK_SESSION_SNAPSHOT_KEY,
          encodeBytesBase64(exported)
        );
      }
    } catch {
      // Ignore storage quota or blocked Web Storage errors
    }
  }

  private async persistWebStoreIfNeeded(): Promise<void> {
    if (!this.isWeb() || !this.webSqlJsDb) {
      return;
    }

    const task = this.persistQueue.then(async () => {
      if (!this.webSqlJsDb) return;
      let exported: Uint8Array;
      try {
        exported = this.webSqlJsDb.export();
      } catch {
        return;
      }

      if (this.webIdbAvailable) {
        const saved = await writeWebIdbSnapshot(exported);
        if (saved) {
          return;
        }
        this.webIdbAvailable = false;
        this.lastProtectionMode = 'web-memory';
      }

      this.persistSessionFallbackSnapshot(exported);
    });

    this.persistQueue = task.catch(() => undefined);
    await task;
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(task, task);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  async initialize(): Promise<SQLiteDBConnection> {
    if (this.db) {
      return this.db;
    }
    if (this.initPromise) {
      return this.initPromise;
    }

    this.initPromise = (async () => {
      const connection = this.isWeb()
        ? await this.openWebSqlJsConnection()
        : await this.openNativeCapacitorConnection();

      this.lastMigrationReport = await runSqliteMigrations(connection, () =>
        this.persistWebStoreIfNeeded()
      );

      this.db = connection;
      return connection;
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const db = await this.initialize();
    const res = await db.query(sql, normalizeSqlParams(params));
    return (res.values || []) as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<capSQLiteChanges> {
    return this.enqueueWrite(async () => {
      const db = await this.initialize();
      const result = await db.run(sql, normalizeSqlParams(params), false);
      await this.persistWebStoreIfNeeded();
      return result;
    });
  }

  async execute(statements: string): Promise<capSQLiteChanges> {
    return this.enqueueWrite(async () => {
      const db = await this.initialize();
      const result = await db.execute(statements, false);
      await this.persistWebStoreIfNeeded();
      return result;
    });
  }

  async withTransaction<T>(fn: (tx: SqliteDbExecutor) => Promise<T>): Promise<T> {
    return this.enqueueWrite(async () => {
      const db = await this.initialize();
      await db.beginTransaction();

      const txExecutor: SqliteDbExecutor = {
        query: async <R = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
          const res = await db.query(sql, normalizeSqlParams(params));
          return (res.values || []) as R[];
        },
        run: (sql: string, params: unknown[] = []) =>
          db.run(sql, normalizeSqlParams(params), false),
        execute: (statements: string) => db.execute(statements, false),
      };

      let output: T;
      try {
        output = await fn(txExecutor);
        await db.commitTransaction();
      } catch (err) {
        await db.rollbackTransaction().catch(() => {});
        throw err;
      }

      await this.persistWebStoreIfNeeded();
      return output;
    });
  }

  async getDiagnostics(): Promise<SqliteDiagnostics> {
    const db = await this.initialize();
    const tables = await db.getTableList();
    const fkCheck = await db.query('PRAGMA foreign_key_check;');
    const report = this.lastMigrationReport;

    return {
      databaseName: MAKSET_SQLITE_DB_NAME,
      platform: platformKeyProvider.getPlatform(),
      protectionMode: this.lastProtectionMode,
      schemaVersion: report?.currentVersion ?? MAKSET_SQLITE_VERSION,
      appliedMigrations: report?.appliedVersions ?? [],
      foreignKeyViolations: (fkCheck.values || []).length,
      tableCount: (tables.values || []).length,
    };
  }
}

export const sqliteClient = new MaksetSqliteClient();
