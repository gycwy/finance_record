import { Capacitor } from '@capacitor/core';
import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import initSqlJs, { type Database as SqlJsDatabase } from 'sql.js';
import { SCHEMA_STATEMENTS } from './schema';
import { DEFAULT_OFFLINE_RATES, FOREIGN_CURRENCIES } from '../constants/presets';
import { getCurrentYearMonth, getTodayIso } from '../utils/format';

export type SqlParam = string | number | null;

export interface SqliteEngine {
  query<T extends Record<string, unknown>>(sql: string, params?: SqlParam[]): Promise<T[]>;
  run(sql: string, params?: SqlParam[]): Promise<void>;
  executeBatch(statements: { sql: string; params?: SqlParam[] }[]): Promise<void>;
  isNative(): boolean;
}

const DB_NAME = 'wealth_ledger_v1';
const IDB_NAME = 'wealth_ledger_sqlite_store';
const IDB_STORE = 'blobs';
const IDB_KEY = 'sqlite_main_db';

async function loadFromIndexedDb(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
        getReq.onsuccess = () => {
          const val = getReq.result;
          if (val instanceof Uint8Array) resolve(val);
          else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
          else resolve(null);
        };
        getReq.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveToIndexedDb(bytes: Uint8Array): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

class WebSqlJsEngine implements SqliteEngine {
  private db: SqlJsDatabase;
  private persistEnabled: boolean;

  constructor(db: SqlJsDatabase, persistEnabled = true) {
    this.db = db;
    this.persistEnabled = persistEnabled;
  }

  isNative(): boolean {
    return false;
  }

  private async persist(): Promise<void> {
    if (!this.persistEnabled) return;
    const exported = this.db.export();
    await saveToIndexedDb(exported);
  }

  async query<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      const rows: T[] = [];
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
    await this.persist();
  }

  async executeBatch(
    statements: { sql: string; params?: SqlParam[] }[]
  ): Promise<void> {
    this.db.run('BEGIN TRANSACTION');
    try {
      for (const s of statements) {
        const stmt = this.db.prepare(s.sql);
        try {
          stmt.bind(s.params ?? []);
          stmt.step();
        } finally {
          stmt.free();
        }
      }
      this.db.run('COMMIT');
    } catch (err) {
      this.db.run('ROLLBACK');
      throw err;
    }
    await this.persist();
  }
}

class NativeCapacitorSqliteEngine implements SqliteEngine {
  private conn: SQLiteDBConnection;

  constructor(conn: SQLiteDBConnection) {
    this.conn = conn;
  }

  isNative(): boolean {
    return true;
  }

  async query<T extends Record<string, unknown>>(
    sql: string,
    params: SqlParam[] = []
  ): Promise<T[]> {
    const res = await this.conn.query(sql, params);
    return (res.values ?? []) as T[];
  }

  async run(sql: string, params: SqlParam[] = []): Promise<void> {
    await this.conn.run(sql, params);
  }

  async executeBatch(
    statements: { sql: string; params?: SqlParam[] }[]
  ): Promise<void> {
    const set = statements.map((s) => ({
      statement: s.sql,
      values: s.params ?? [],
    }));
    await this.conn.executeSet(set, true);
  }
}

let singletonEngine: SqliteEngine | null = null;
let initPromise: Promise<SqliteEngine> | null = null;

async function bootstrapDefaults(engine: SqliteEngine): Promise<void> {
  for (const sql of SCHEMA_STATEMENTS) {
    await engine.run(sql);
  }

  // Safe column migrations for existing SQLite databases (v1.0.1 -> v1.0.4)
  try {
    const assetCols = await engine.query<{ name?: string }>(
      `PRAGMA table_info(investment_assets)`
    );
    if (!assetCols.some((c) => c.name === 'quote_source')) {
      await engine.run(
        `ALTER TABLE investment_assets ADD COLUMN quote_source TEXT NOT NULL DEFAULT ''`
      );
    }
    if (!assetCols.some((c) => c.name === 'quote_key')) {
      await engine.run(
        `ALTER TABLE investment_assets ADD COLUMN quote_key TEXT NOT NULL DEFAULT ''`
      );
    }
  } catch {
    // Columns already exist
  }

  try {
    const txCols = await engine.query<{ name?: string }>(
      `PRAGMA table_info(transactions)`
    );
    const txAdditions: [string, string][] = [
      ['refunded_amount_minor', 'INTEGER NOT NULL DEFAULT 0'],
      ['refunded_cny_minor', 'INTEGER NOT NULL DEFAULT 0'],
      ['refund_details_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['import_source', "TEXT NOT NULL DEFAULT ''"],
      ['external_order_id', "TEXT NOT NULL DEFAULT ''"],
      ['merchant_order_id', "TEXT NOT NULL DEFAULT ''"],
      ['counterparty', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of txAdditions) {
      if (!txCols.some((c) => c.name === col)) {
        await engine.run(`ALTER TABLE transactions ADD COLUMN ${col} ${def}`);
      }
    }
  } catch {
    // Columns already exist
  }

  const now = getTodayIso();
  for (const code of FOREIGN_CURRENCIES) {
    await engine.run(
      `INSERT OR IGNORE INTO offline_currency_rates (currency, manual_rate_cny, use_holding_cost, updated_at)
       VALUES (?, ?, 1, ?)`,
      [code, DEFAULT_OFFLINE_RATES[code], now]
    );
  }

  const ym = getCurrentYearMonth();
  await engine.run(
    `INSERT OR IGNORE INTO monthly_configs
     (year_month, sgd_to_cny_rate, hkd_to_cny_rate, usd_to_cny_rate, budget_cny_minor, carryover_minor, note)
     VALUES (?, ?, ?, ?, ?, 0, '')`,
    [
      ym,
      DEFAULT_OFFLINE_RATES.SGD,
      DEFAULT_OFFLINE_RATES.HKD,
      DEFAULT_OFFLINE_RATES.USD,
      400000,
    ]
  );

  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('pnlColorScheme', 'CN_RED_UP')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('defaultMonthlyBudgetCny', '4000')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('goldReferencePriceCny', '782')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('portfolioTotalBudgetCny', '100000')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('stocksTargetPct', '60')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('bondsTargetPct', '0')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('goldTargetPct', '20')`
  );
  await engine.run(
    `INSERT OR IGNORE INTO app_settings (key, value) VALUES ('cashTargetPct', '20')`
  );
}

export async function getDb(): Promise<SqliteEngine> {
  if (singletonEngine) return singletonEngine;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    let engine: SqliteEngine;

    if (Capacitor.isNativePlatform()) {
      const sqlite = new SQLiteConnection(CapacitorSQLite);
      const ret = await sqlite.checkConnectionsConsistency();
      const isConn = (await sqlite.isConnection(DB_NAME, false)).result;
      const conn =
        ret.result && isConn
          ? await sqlite.retrieveConnection(DB_NAME, false)
          : await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
      await conn.open();
      engine = new NativeCapacitorSqliteEngine(conn);
    } else {
      const SQL = await initSqlJs({
        locateFile: (file: string) => {
          const name = file.endsWith('.wasm') ? file : 'sql-wasm-browser.wasm';
          return `${import.meta.env.BASE_URL}${name}`;
        },
      });
      const saved = await loadFromIndexedDb();
      const rawDb = saved ? new SQL.Database(saved) : new SQL.Database();
      engine = new WebSqlJsEngine(rawDb, true);
    }

    await bootstrapDefaults(engine);
    singletonEngine = engine;
    return engine;
  })();

  return initPromise;
}

/**
 * Helper for Vitest / automated unit tests to spin up an isolated in-memory SQLite instance.
 */
export async function createInMemoryTestDb(): Promise<SqliteEngine> {
  const SQL = await initSqlJs();
  const rawDb = new SQL.Database();
  const engine = new WebSqlJsEngine(rawDb, false);
  await bootstrapDefaults(engine);
  singletonEngine = engine;
  initPromise = Promise.resolve(engine);
  return engine;
}
