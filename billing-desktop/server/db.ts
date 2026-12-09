import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

/**
 * Database layer (Postgres).
 *
 * Online (Vercel): Neon Postgres via `DATABASE_URL` (node-postgres pool).
 * Local / tests / desktop: PGlite (real Postgres compiled to WASM), stored in the data folder.
 *
 * The interface intentionally mirrors the old better-sqlite3 API (prepare → get/all/run,
 * transaction) but every call is async. SQL is written once and translated here:
 *   `?` / `@name` placeholders → `$n`, `LIKE` → `ILIKE` (SQLite LIKE was case-insensitive),
 *   `IFNULL(` → `COALESCE(`, and INSERTs return the new id (`lastInsertRowid`).
 */

export type RunResult = { changes: number; lastInsertRowid: number };
export type Stmt = {
  get(...params: unknown[]): Promise<unknown>;
  all(...params: unknown[]): Promise<unknown[]>;
  run(...params: unknown[]): Promise<RunResult>;
};
export type DB = {
  kind: "postgres" | "pglite";
  prepare(sql: string): Stmt;
  /** Wraps `fn` in a single transaction; returns a function to call (mirrors better-sqlite3). */
  transaction<T>(fn: () => Promise<T>): () => Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
};

type QueryResult = { rows: Record<string, unknown>[]; rowCount: number };
type Executor = { query(text: string, params: unknown[]): Promise<QueryResult>; exec(text: string): Promise<void> };

/** Tables without an `id` column (INSERTs into these don't return an id). */
const NO_ID_TABLES = new Set(["settings", "sessions", "schema_migrations"]);

const sqlCache = new Map<string, { text: string; names: string[] | null }>();

/** Replace placeholders outside of quoted strings. */
function translate(sql: string, named: boolean): { text: string; names: string[] | null } {
  const key = (named ? "N:" : "P:") + sql;
  const hit = sqlCache.get(key);
  if (hit) return hit;
  let out = "";
  let n = 0;
  const names: string[] = [];
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      continue;
    }
    if (!named && ch === "?") {
      out += `$${++n}`;
      continue;
    }
    if (named && ch === "@" && /[A-Za-z_]/.test(sql[i + 1] ?? "")) {
      let j = i + 1;
      while (j < sql.length && /\w/.test(sql[j])) j++;
      const name = sql.slice(i + 1, j);
      let idx = names.indexOf(name);
      if (idx < 0) {
        names.push(name);
        idx = names.length - 1;
      }
      out += `$${idx + 1}`;
      i = j - 1;
      continue;
    }
    out += ch;
  }
  out = out.replace(/\bLIKE\b/g, "ILIKE").replace(/\bIFNULL\(/gi, "COALESCE(");
  const res = { text: out, names: named ? names : null };
  sqlCache.set(key, res);
  return res;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v);

function bind(sql: string, params: unknown[]): { text: string; values: unknown[] } {
  if (params.length === 1 && isPlainObject(params[0])) {
    const t = translate(sql, true);
    const obj = params[0];
    return { text: t.text, values: t.names!.map((k) => norm(obj[k])) };
  }
  return { text: translate(sql, false).text, values: params.map(norm) };
}

const norm = (v: unknown) => (v === undefined ? null : typeof v === "boolean" ? (v ? 1 : 0) : v);

function makeDb(kind: DB["kind"], base: Executor, runTx: <T>(fn: (ex: Executor) => Promise<T>) => Promise<T>, close: () => Promise<void>): DB {
  const als = new AsyncLocalStorage<Executor>();
  const ex = () => als.getStore() ?? base;
  const db: DB = {
    kind,
    prepare(sql: string): Stmt {
      return {
        async get(...params) {
          const b = bind(sql, params);
          const r = await ex().query(b.text, b.values);
          return r.rows[0];
        },
        async all(...params) {
          const b = bind(sql, params);
          return (await ex().query(b.text, b.values)).rows;
        },
        async run(...params) {
          let { text, values } = bind(sql, params);
          const m = /^\s*INSERT\s+INTO\s+(\w+)/i.exec(text);
          const wantsId = !!m && !NO_ID_TABLES.has(m[1].toLowerCase()) && !/\bRETURNING\b/i.test(text);
          if (wantsId) text += " RETURNING id";
          const r = await ex().query(text, values);
          return { changes: r.rowCount ?? 0, lastInsertRowid: wantsId ? Number(r.rows[0]?.id ?? 0) : 0 };
        },
      };
    },
    transaction<T>(fn: () => Promise<T>) {
      return () => {
        if (als.getStore()) return fn(); // already inside a transaction: join it
        return runTx((txEx) => als.run(txEx, fn));
      };
    },
    async exec(sql: string) {
      await ex().exec(sql);
    },
    close,
  };
  return db;
}

// ---- Postgres (Neon) ----
let typesConfigured = false;
function configurePgTypes() {
  if (typesConfigured) return;
  typesConfigured = true;
  pg.types.setTypeParser(20, (v: string) => Number(v)); // int8 (COUNT/SUM) → number
  pg.types.setTypeParser(1700, (v: string) => Number(v)); // numeric → number
}

export async function openPostgres(connectionString: string): Promise<DB> {
  configurePgTypes();
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis: 10_000,
    keepAlive: true,
    ssl: /sslmode=disable/.test(connectionString) ? undefined : { rejectUnauthorized: true },
  });
  const base: Executor = {
    async query(text, params) {
      const r = await pool.query(text, params);
      return { rows: r.rows, rowCount: r.rowCount ?? 0 };
    },
    async exec(text) {
      await pool.query(text);
    },
  };
  const runTx = async <T,>(fn: (ex: Executor) => Promise<T>) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const out = await fn({
        async query(text, params) {
          const r = await client.query(text, params);
          return { rows: r.rows, rowCount: r.rowCount ?? 0 };
        },
        async exec(text) {
          await client.query(text);
        },
      });
      await client.query("COMMIT");
      return out;
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  };
  const db = makeDb("postgres", base, runTx, () => pool.end());
  await migrate(db);
  return db;
}

// ---- PGlite (local / tests / desktop) ----
export async function openPglite(dir: string | null): Promise<DB> {
  const { PGlite } = await import("@electric-sql/pglite");
  if (dir) fs.mkdirSync(dir, { recursive: true });
  const lite = new PGlite(dir ?? undefined, { parsers: { 20: (v: string) => Number(v), 1700: (v: string) => Number(v) } });
  await lite.waitReady;
  type LiteLike = { query: (t: string, p: unknown[]) => Promise<{ rows: unknown[]; affectedRows?: number }>; exec: (t: string) => Promise<unknown> };
  const wrap = (q: LiteLike): Executor => ({
    async query(text, params) {
      const r = await q.query(text, params);
      return { rows: r.rows as Record<string, unknown>[], rowCount: r.affectedRows ?? r.rows.length };
    },
    async exec(text) {
      await q.exec(text);
    },
  });
  const base = wrap(lite);
  const runTx = <T,>(fn: (ex: Executor) => Promise<T>) => lite.transaction((tx) => fn(wrap(tx))) as Promise<T>;
  const db = makeDb("pglite", base, runTx, () => lite.close());
  await migrate(db);
  return db;
}

/** Opens the online database when DATABASE_URL is set, otherwise a local PGlite folder. */
export function openDatabase(dataDir: string | null): Promise<DB> {
  const url = process.env.DATABASE_URL;
  if (url) return openPostgres(url);
  return openPglite(dataDir ? path.join(dataDir, "pgdata") : null);
}

/**
 * Schema migrations. Append new entries; never edit an applied migration.
 * Money columns are INTEGER paise. Dates are ISO strings (YYYY-MM-DD) and
 * timestamps are ISO 8601 UTC strings (kept as TEXT, exactly like the SQLite version).
 * Written in the original SQLite dialect and converted by `toPgDdl`.
 */
const MIGRATIONS: string[] = [
  /* 1 — initial schema */ `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

  CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','physiotherapist','reception')),
    active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT,
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE patients (
    id INTEGER PRIMARY KEY,
    patient_code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    gender TEXT,
    date_of_birth TEXT,
    address TEXT,
    emergency_contact TEXT,
    admin_notes TEXT,
    consent_recorded_at TEXT,
    anonymised_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX patients_name_idx ON patients (name COLLATE NOCASE);
  CREATE INDEX patients_phone_idx ON patients (phone);

  -- Clinical notes are kept apart from billing data and restricted by role.
  CREATE TABLE clinical_notes (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    author_id INTEGER REFERENCES users(id),
    note TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );

  CREATE TABLE services (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    default_price INTEGER NOT NULL DEFAULT 0,
    taxable INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY,
    invoice_no TEXT NOT NULL UNIQUE,
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    invoice_date TEXT NOT NULL,
    subtotal INTEGER NOT NULL,
    discount_total INTEGER NOT NULL,
    tax_total INTEGER NOT NULL,
    total INTEGER NOT NULL,
    paid INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK (status IN ('unpaid','partial','paid','void')),
    notes TEXT,
    void_reason TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX invoices_patient_idx ON invoices (patient_id);
  CREATE INDEX invoices_date_idx ON invoices (invoice_date);

  CREATE TABLE invoice_items (
    id INTEGER PRIMARY KEY,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    service_id INTEGER REFERENCES services(id),
    description TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    unit_price INTEGER NOT NULL,
    discount INTEGER NOT NULL,
    tax_rate_bp INTEGER NOT NULL,
    tax INTEGER NOT NULL,
    total INTEGER NOT NULL
  );

  CREATE TABLE payments (
    id INTEGER PRIMARY KEY,
    receipt_no TEXT NOT NULL UNIQUE,
    invoice_id INTEGER NOT NULL REFERENCES invoices(id),
    amount INTEGER NOT NULL CHECK (amount > 0),
    method TEXT NOT NULL,
    reference TEXT,
    paid_on TEXT NOT NULL,
    received_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX payments_date_idx ON payments (paid_on);
  CREATE INDEX payments_invoice_idx ON payments (invoice_id);

  CREATE TABLE appointments (
    id INTEGER PRIMARY KEY,
    patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    visit_type TEXT NOT NULL CHECK (visit_type IN ('clinic','home')),
    date TEXT NOT NULL,
    time TEXT NOT NULL,
    physiotherapist TEXT,
    status TEXT NOT NULL CHECK (status IN ('requested','confirmed','completed','cancelled','no_show')),
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE INDEX appointments_date_idx ON appointments (date, time);

  CREATE TABLE audit_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    user_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    entity TEXT,
    entity_id TEXT,
    details TEXT
  );
  CREATE INDEX audit_at_idx ON audit_log (at);

  CREATE TABLE backup_log (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    kind TEXT NOT NULL,
    destination TEXT,
    file TEXT,
    size INTEGER,
    sha256 TEXT,
    encrypted INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL,
    message TEXT
  );
  `,
  /* 2 — website appointment inquiries sync */ `
  CREATE TABLE appointment_inquiries (
    id INTEGER PRIMARY KEY,
    remote_id INTEGER,
    reference TEXT NOT NULL UNIQUE,
    visit_type TEXT NOT NULL CHECK (visit_type IN ('clinic', 'home')),
    patient_name TEXT NOT NULL,
    mobile TEXT NOT NULL,
    email TEXT,
    address TEXT,
    locality TEXT,
    pin_code TEXT,
    preferred_date TEXT NOT NULL,
    preferred_time TEXT NOT NULL,
    reason TEXT,
    notes TEXT,
    consent_at TEXT NOT NULL,
    submitted_at TEXT NOT NULL,
    synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX appointment_inquiries_submitted_idx ON appointment_inquiries (submitted_at DESC, remote_id DESC, id DESC);
  CREATE INDEX appointment_inquiries_remote_idx ON appointment_inquiries (remote_id);
  CREATE INDEX appointment_inquiries_mobile_idx ON appointment_inquiries (mobile);
  `,
  /* 3 — electronic handwritten signatures & Detailed Physiotherapy Bills */ `
  CREATE TABLE saved_signatures (
    id INTEGER PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    signer_name TEXT NOT NULL,
    signer_qualification TEXT NOT NULL DEFAULT '',
    image_cipher TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE document_signatures (
    id INTEGER PRIMARY KEY,
    doc_type TEXT NOT NULL CHECK (doc_type IN ('invoice', 'receipt', 'detailed_bill', 'session_statement')),
    doc_id INTEGER NOT NULL,
    doc_no TEXT NOT NULL,
    doc_version INTEGER NOT NULL DEFAULT 1,
    payload_sha256 TEXT NOT NULL,
    image_cipher TEXT NOT NULL,
    signer_user_id INTEGER NOT NULL REFERENCES users(id),
    signer_username TEXT NOT NULL,
    signer_name TEXT NOT NULL,
    signer_qualification TEXT NOT NULL DEFAULT '',
    signed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (doc_type, doc_id, doc_version)
  );
  CREATE INDEX document_signatures_lookup_idx ON document_signatures (doc_type, doc_id);

  CREATE TABLE detailed_bills (
    id INTEGER PRIMARY KEY,
    bill_no TEXT NOT NULL UNIQUE,
    version INTEGER NOT NULL DEFAULT 1,
    parent_bill_id INTEGER REFERENCES detailed_bills(id),
    superseded_by_id INTEGER REFERENCES detailed_bills(id),
    patient_id INTEGER NOT NULL REFERENCES patients(id),
    patient_name TEXT NOT NULL,
    patient_age_gender TEXT NOT NULL DEFAULT '',
    referred_by TEXT NOT NULL DEFAULT '',
    treatment_start_date TEXT NOT NULL,
    treatment_end_date TEXT NOT NULL,
    bill_date TEXT NOT NULL,
    default_charge INTEGER NOT NULL DEFAULT 120000,
    total_sessions INTEGER NOT NULL,
    total_amount INTEGER NOT NULL,
    amount_in_words TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('draft', 'ready_for_signature', 'signed', 'finalized', 'shared', 'cancelled', 'superseded')),
    signed_at TEXT,
    shared_at TEXT,
    notes TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX detailed_bills_patient_idx ON detailed_bills (patient_id, bill_date DESC);
  CREATE INDEX detailed_bills_status_idx ON detailed_bills (status, updated_at DESC);

  CREATE TABLE detailed_bill_sessions (
    id INTEGER PRIMARY KEY,
    detailed_bill_id INTEGER NOT NULL REFERENCES detailed_bills(id) ON DELETE CASCADE,
    sl_no INTEGER NOT NULL,
    session_date TEXT NOT NULL,
    day_name TEXT NOT NULL,
    particulars TEXT NOT NULL DEFAULT 'Physiotherapy Charges',
    amount INTEGER NOT NULL,
    source_appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL
  );
  CREATE INDEX detailed_bill_sessions_bill_idx ON detailed_bill_sessions (detailed_bill_id, sl_no ASC);
  `,
  /* 4 — online: automatic daily backup snapshots (full JSON copy of all records) */ `
  CREATE TABLE backup_snapshots (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    kind TEXT NOT NULL,
    size INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    data TEXT NOT NULL
  );
  `,
  /* 5 — seed website physiotherapy services into catalogue (non-destructive) */ `
  INSERT INTO services (name, default_price, taxable, active) VALUES
    ('Physiotherapy Consultation & Treatment', 120000, 0, 1),
    ('Back and Neck Pain Physiotherapy', 120000, 0, 1),
    ('Shoulder Pain Rehabilitation', 120000, 0, 1),
    ('Knee Injury Rehabilitation', 120000, 0, 1),
    ('Sports Injury Rehabilitation', 120000, 0, 1),
    ('Post-Surgical Rehabilitation', 120000, 0, 1),
    ('Home Visit Physiotherapy', 120000, 0, 1),
    ('Neurological Rehabilitation', 120000, 0, 1),
    ('Meniscus Injury Rehabilitation', 120000, 0, 1),
    ('Knee Replacement Rehabilitation', 120000, 0, 1),
    ('Joint Pain Management', 120000, 0, 1)
  ON CONFLICT (name) DO NOTHING;
  `,
  /* 6 — owner decision (Dec 8 2026): standard session price ₹500 instead of ₹1,200. Only prices still at ₹1,200 change; old bills keep their amounts. */ `
  UPDATE services SET default_price = 50000 WHERE default_price = 120000;
  UPDATE settings SET value = replace(value, '"defaultSessionChargePaise":120000', '"defaultSessionChargePaise":50000') WHERE key = 'app_settings';
  `,
  /* 7 — composite performance indexes for dashboard, filters, joins & sessions */ `
  CREATE INDEX IF NOT EXISTS invoices_status_date_idx ON invoices (status, invoice_date DESC, id DESC);
  CREATE INDEX IF NOT EXISTS appointments_status_date_idx ON appointments (status, date, time);
  CREATE INDEX IF NOT EXISTS invoice_items_invoice_idx ON invoice_items (invoice_id);
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
  CREATE INDEX IF NOT EXISTS clinical_notes_patient_idx ON clinical_notes (patient_id, created_at DESC);
  `,
  /* 8 — bidirectional website appointment status & confirmed schedule mirroring */ `
  ALTER TABLE appointment_inquiries ADD COLUMN website_status TEXT NOT NULL DEFAULT 'pending_approval';
  ALTER TABLE appointment_inquiries ADD COLUMN confirmed_date TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN confirmed_time TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN proposed_date TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN proposed_time TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN clinic_message TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN remote_updated_at TEXT;
  ALTER TABLE appointment_inquiries ADD COLUMN linked_patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL;
  ALTER TABLE appointment_inquiries ADD COLUMN linked_appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL;
  ALTER TABLE appointments ADD COLUMN website_reference TEXT;
  CREATE UNIQUE INDEX IF NOT EXISTS appointments_website_ref_idx ON appointments (website_reference);
  `,
];


export const EXPECTED_TABLES = ["settings", "users", "patients", "invoices", "invoice_items", "payments", "appointments", "audit_log"];

const PG_NOW = `to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

export function toPgDdl(sql: string): string {
  return sql
    .replace(/\bINTEGER PRIMARY KEY\b/g, "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY")
    .replace(/DEFAULT \(strftime\('%Y-%m-%dT%H:%M:%fZ',\s*'now'\)\)/g, `DEFAULT (${PG_NOW})`)
    .replace(/username TEXT NOT NULL UNIQUE COLLATE NOCASE/g, "username TEXT NOT NULL")
    .replace(/\((\w+) COLLATE NOCASE\)/g, "(lower($1))");
}

/** Extra Postgres-only statements appended to a migration (by index). */
const PG_EXTRA: Record<number, string> = {
  0: "CREATE UNIQUE INDEX users_username_ci ON users (lower(username));",
};

export async function migrate(db: DB) {
  const readVersion = () => db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations").get() as Promise<{ v: number }>;
  try {
    if ((await readVersion()).v >= MIGRATIONS.length) return;
  } catch (err) {
    // A new database has no migration ledger yet.
    if ((err as { code?: string }).code !== "42P01") throw err;
  }
  await db.transaction(async () => {
    if (db.kind === "postgres") await db.exec("SELECT pg_advisory_xact_lock(918273645)");
    await db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    const row = await readVersion();
    for (let v = row.v; v < MIGRATIONS.length; v++) {
      await db.exec(toPgDdl(MIGRATIONS[v]) + "\n" + (PG_EXTRA[v] ?? ""));
      await db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(v + 1, nowIso());
    }
  })();
}

export const nowIso = () => new Date().toISOString();

/** Local calendar date (YYYY-MM-DD) in the clinic's timezone. */
export function today(tz = "Asia/Kolkata") {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
}
