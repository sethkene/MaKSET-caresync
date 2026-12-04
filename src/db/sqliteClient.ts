import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type capSQLiteChanges,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import { defineCustomElements as jeepSqliteDefineCustomElements } from 'jeep-sqlite/loader';
import { runSqliteMigrations, type MigrationExecutionReport } from './migrator';
import { platformKeyProvider, type StorageProtectionMode } from './platformKeyProvider';

export const MAKSET_SQLITE_DB_NAME = 'makset_local_db';
export const MAKSET_SQLITE_VERSION = 2;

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

class MaksetSqliteClient implements SqliteDbExecutor {
  private sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private initPromise: Promise<SQLiteDBConnection> | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private persistQueue: Promise<void> = Promise.resolve();
  private webStoreReady = false;
  private webStorePersistUnavailable = false;
  private webPersistWarned = false;
  private lastMigrationReport: MigrationExecutionReport | null = null;
  private lastProtectionMode: StorageProtectionMode = 'web-indexeddb';

  private isWeb(): boolean {
    return !Capacitor.isNativePlatform();
  }

  private async ensureWebJeepElement(): Promise<void> {
    if (!this.isWeb() || this.webStoreReady) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      throw new Error('Browser DOM is required to initialize jeep-sqlite web runtime.');
    }

    if (!customElements.get('jeep-sqlite')) {
      jeepSqliteDefineCustomElements(window);
    }

    let el = document.querySelector('jeep-sqlite');
    if (!el) {
      el = document.createElement('jeep-sqlite');
      el.setAttribute('wasmPath', '/assets');
      document.body.appendChild(el);
    }

    await customElements.whenDefined('jeep-sqlite');

    const jeepEl = el as HTMLElement & { isStoreOpen?: () => Promise<boolean> };
    if (typeof jeepEl.isStoreOpen === 'function') {
      const deadline = Date.now() + 2000;
      while (Date.now() < deadline) {
        const opened = await jeepEl.isStoreOpen().catch(() => false);
        if (opened) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }

    await this.sqlite.initWebStore();
    this.webStoreReady = true;
  }

  private async persistWebStoreIfNeeded(): Promise<void> {
    if (!this.isWeb() || !this.webStoreReady || this.webStorePersistUnavailable) {
      return;
    }

    const task = this.persistQueue.then(async () => {
      if (this.webStorePersistUnavailable) return;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await this.sqlite.saveToStore(MAKSET_SQLITE_DB_NAME);
          return;
        } catch (err) {
          if (attempt === 0) {
            await new Promise((resolve) => setTimeout(resolve, 60));
            continue;
          }
          this.webStorePersistUnavailable = true;
          if (!this.webPersistWarned) {
            this.webPersistWarned = true;
            console.warn(
              '[MaKSET SQLite] Web IndexedDB snapshot persistence unavailable; continuing with live in-memory WASM SQLite:',
              err
            );
          }
        }
      }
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
      await this.ensureWebJeepElement();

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
    const res = await db.query(sql, params);
    return (res.values || []) as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<capSQLiteChanges> {
    return this.enqueueWrite(async () => {
      const db = await this.initialize();
      const result = await db.run(sql, params, false);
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
          const res = await db.query(sql, params);
          return (res.values || []) as R[];
        },
        run: (sql: string, params: unknown[] = []) => db.run(sql, params, false),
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
