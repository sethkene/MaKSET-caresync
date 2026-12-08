declare module 'sql.js' {
  export interface SqlJsStatement {
    bind(values?: unknown[] | Record<string, unknown>): boolean;
    step(): boolean;
    getAsObject(params?: unknown[] | Record<string, unknown>): Record<string, unknown>;
    free(): boolean;
  }

  export interface SqlJsExecResult {
    columns: string[];
    values: unknown[][];
  }

  export interface SqlJsDatabase {
    exec(sql: string, params?: unknown[] | Record<string, unknown>): SqlJsExecResult[];
    prepare(sql: string, params?: unknown[] | Record<string, unknown>): SqlJsStatement;
    getRowsModified(): number;
    export(): Uint8Array;
    close(): void;
  }

  export interface SqlJsStatic {
    Database: new (data?: ArrayLike<number> | Buffer | null) => SqlJsDatabase;
  }

  export interface SqlJsConfig {
    locateFile?: (url: string, scriptDirectory?: string) => string;
  }

  export default function initSqlJs(config?: SqlJsConfig): Promise<SqlJsStatic>;
}
