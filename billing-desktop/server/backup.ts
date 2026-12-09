import crypto from "node:crypto";
import { clearSessionCache } from "./auth";
import type { Ctx } from "./context";
import { nowIso, type DB } from "./db";
import { clearSettingsCache, getKV, setKV } from "./settings";

/**
 * Backups for the online (Postgres) billing app.
 *
 * - A backup is a single JSON document containing every row of every business table.
 * - "Download backup" gives the admin a file to keep (e.g. Google Drive / laptop).
 * - Automatic snapshots (daily, via the scheduler or the /api/cron/backup endpoint)
 *   are stored in `backup_snapshots`; the newest SNAPSHOT_KEEP are kept.
 * - Restore replaces all records from a snapshot or an uploaded file, after first
 *   taking a safety snapshot of the current data.
 */

export class BackupError extends Error {}

export const BACKUP_APP_ID = "namma-physio-billing";
export const SNAPSHOT_KEEP = 30;

/** Tables in dependency order (parents first). Sessions are deliberately excluded. */
export const BACKUP_TABLES = [
  "settings",
  "users",
  "patients",
  "clinical_notes",
  "services",
  "invoices",
  "invoice_items",
  "payments",
  "appointments",
  "appointment_inquiries",
  "saved_signatures",
  "document_signatures",
  "detailed_bills",
  "detailed_bill_sessions",
  "audit_log",
  "backup_log",
] as const;

export type BackupDoc = {
  app: typeof BACKUP_APP_ID;
  format: 1;
  exportedAt: string;
  counts: Record<string, number>;
  tables: Record<string, Record<string, unknown>[]>;
};

export async function exportAll(db: DB): Promise<BackupDoc> {
  const tables: BackupDoc["tables"] = {};
  const counts: Record<string, number> = {};
  for (const t of BACKUP_TABLES) {
    const order = t === "settings" ? "key" : "id";
    tables[t] = (await db.prepare(`SELECT * FROM ${t} ORDER BY ${order}`).all()) as Record<string, unknown>[];
    counts[t] = tables[t].length;
  }
  return { app: BACKUP_APP_ID, format: 1, exportedAt: nowIso(), counts, tables };
}

export function validateBackup(doc: unknown): BackupDoc {
  const d = doc as Partial<BackupDoc> | null;
  if (!d || d.app !== BACKUP_APP_ID || d.format !== 1 || typeof d.tables !== "object" || !d.tables) {
    throw new BackupError("This is not a Namma Physio billing backup file");
  }
  for (const t of ["settings", "users", "patients", "invoices"]) {
    if (!Array.isArray(d.tables[t])) throw new BackupError(`Backup is missing the ${t} table`);
  }
  if (!d.tables.users.length) throw new BackupError("Backup has no user accounts; restoring it would lock everyone out");
  return d as BackupDoc;
}

export async function createSnapshot(ctx: Ctx, kind: "manual" | "scheduled" | "pre-restore"): Promise<{ id: number; at: string; size: number }> {
  try {
    const doc = await exportAll(ctx.db);
    const json = JSON.stringify(doc);
    const sha256 = crypto.createHash("sha256").update(json).digest("hex");
    const size = Buffer.byteLength(json);
    const info = await ctx.db.prepare("INSERT INTO backup_snapshots (kind, size, sha256, data) VALUES (?, ?, ?, ?)").run(kind, size, sha256, json);
    // Keep only the newest SNAPSHOT_KEEP snapshots
    await ctx.db
      .prepare("DELETE FROM backup_snapshots WHERE id NOT IN (SELECT id FROM backup_snapshots ORDER BY id DESC LIMIT ?)")
      .run(SNAPSHOT_KEEP);
    await ctx.db
      .prepare("INSERT INTO backup_log (kind, destination, file, size, sha256, encrypted, ok, message) VALUES (?, ?, ?, ?, ?, 0, 1, ?)")
      .run(kind, "online snapshot", `snapshot #${info.lastInsertRowid}`, size, sha256, null);
    const at = nowIso();
    await setKV(ctx.db, "last_backup_at", at);
    await setKV(ctx.db, "last_backup_error", null);
    return { id: info.lastInsertRowid, at, size };
  } catch (e) {
    const msg = (e as Error).message;
    await setKV(ctx.db, "last_backup_error", msg).catch(() => {});
    throw e;
  }
}

export async function listSnapshots(db: DB) {
  return (await db.prepare("SELECT id, at, kind, size, sha256 FROM backup_snapshots ORDER BY id DESC").all()) as {
    id: number;
    at: string;
    kind: string;
    size: number;
    sha256: string;
  }[];
}

export async function snapshotDoc(db: DB, id: number): Promise<BackupDoc> {
  const row = (await db.prepare("SELECT data FROM backup_snapshots WHERE id = ?").get(id)) as { data: string } | undefined;
  if (!row) throw new BackupError("Snapshot not found");
  return validateBackup(JSON.parse(row.data));
}

/** Replaces every business record with the contents of `doc` (single transaction). */
export async function restoreFromDoc(ctx: Ctx, input: unknown): Promise<{ safetySnapshotId: number; counts: Record<string, number> }> {
  const doc = validateBackup(input);
  const safety = await createSnapshot(ctx, "pre-restore");
  const counts: Record<string, number> = {};
  await ctx.db.transaction(async () => {
    await ctx.db.exec(`TRUNCATE ${[...BACKUP_TABLES, "sessions"].join(", ")} RESTART IDENTITY CASCADE`);
    for (const t of BACKUP_TABLES) {
      const rows = doc.tables[t] ?? [];
      counts[t] = rows.length;
      for (const row of rows) {
        const cols = Object.keys(row).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c));
        if (!cols.length) continue;
        await ctx.db.prepare(`INSERT INTO ${t} (${cols.join(", ")}) OVERRIDING SYSTEM VALUE VALUES (${cols.map(() => "?").join(", ")})`).run(...cols.map((c) => row[c]));
      }
      if (t !== "settings") {
        // Move the id sequence past the restored ids so new records don't collide
        await ctx.db.exec(`SELECT setval(pg_get_serial_sequence('${t}', 'id'), GREATEST(COALESCE((SELECT MAX(id) FROM ${t}), 0), 1), (SELECT COUNT(*) > 0 FROM ${t}))`);
      }
    }
  })();
  clearSessionCache(ctx.db);
  clearSettingsCache(ctx.db);
  return { safetySnapshotId: safety.id, counts };
}

export function isDue(lastIso: string | null, now = new Date()): boolean {
  if (!lastIso) return true;
  return now.getTime() - new Date(lastIso).getTime() >= 23 * 3600_000;
}

/** Runs a daily snapshot while a long-lived server is up (local/desktop). Online uses the cron endpoint. */
export function startScheduler(ctx: Ctx, log: (msg: string) => void = console.log) {
  const tick = async () => {
    try {
      if (isDue(await getKV(ctx.db, "last_backup_at"))) {
        const s = await createSnapshot(ctx, "scheduled");
        log(`Backup snapshot #${s.id} saved (${s.size} bytes)`);
      }
    } catch (e) {
      log(`Backup failed: ${(e as Error).message}`);
    }
  };
  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, 60 * 60_000);
  return () => {
    clearTimeout(first);
    clearInterval(timer);
  };
}
