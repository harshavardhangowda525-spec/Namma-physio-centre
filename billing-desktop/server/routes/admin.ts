import express, { Router, type Response } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import {
  SESSION_COOKIE, attemptLogin, audit, clearSessionCache, createSession, destroySession, destroyUserSessions, hashPassword, passwordProblem,
  requireAuth, requirePerm, verifyPassword,
} from "../auth";
import { BackupError, SNAPSHOT_KEEP, createSnapshot, exportAll, listSnapshots, restoreFromDoc, snapshotDoc } from "../backup";
import type { Ctx } from "../context";
import { nowIso } from "../db";
import { getKV, getSettings, saveSettings, settingsSchema } from "../settings";
import { HttpError } from "./core";

const roleEnum = z.enum(["admin", "physiotherapist", "reception"]);
const username = z.string().trim().min(3, "Username must be at least 3 characters").max(40).regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, dashes or underscores");

/** True when running as the online (HTTPS) app rather than the local 127.0.0.1 server. */
export const isOnline = () => Boolean(process.env.NPB_PUBLIC_ORIGIN);

function setSessionCookie(res: Response, token: string, maxAgeMs: number) {
  // Online: HTTPS-only cookie. Locally (http://127.0.0.1) Secure cannot be used.
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: "strict", secure: isOnline(), path: "/", maxAge: maxAgeMs });
}

/** Online, the first-run admin setup needs a one-time code (NPB_SETUP_CODE) so a stranger can't claim the app. */
function setupCodeOk(given: unknown): boolean {
  const code = process.env.NPB_SETUP_CODE;
  if (!code) return !isOnline();
  if (typeof given !== "string") return false;
  const a = crypto.createHash("sha256").update(given.trim()).digest();
  const b = crypto.createHash("sha256").update(code).digest();
  return crypto.timingSafeEqual(a, b);
}

function checkPassword(pw: string) {
  const p = passwordProblem(pw);
  if (p) throw new HttpError(400, p);
}

export function authRoutes(ctx: Ctx) {
  const r = Router();
  let knownHasUsers = false;
  const userCount = async () => {
    const c = ((await ctx.db.prepare("SELECT COUNT(*) c FROM users").get()) as { c: number }).c;
    if (c > 0) knownHasUsers = true;
    return c;
  };

  r.get("/auth/status", async (req, res) => {
    const [needsSetup, settings] = await Promise.all([
      req.user || knownHasUsers ? Promise.resolve(false) : userCount().then((c) => c === 0),
      getSettings(ctx.db),
    ]);
    res.json({
      needsSetup,
      setupCodeRequired: needsSetup && (isOnline() || !!process.env.NPB_SETUP_CODE),
      user: req.user ?? null,
      clinicName: settings.clinic.name,
    });
  });

  /** First-run: create the clinic admin account. Only works while no users exist. */
  r.post("/auth/setup", async (req, res) => {
    if ((await userCount()) > 0) throw new HttpError(409, "Setup has already been completed");
    const d = z.object({ username, displayName: z.string().trim().min(2).max(80), password: z.string(), setupCode: z.string().optional() }).parse(req.body);
    if (!setupCodeOk(d.setupCode)) throw new HttpError(403, "The setup code is incorrect");
    checkPassword(d.password);
    const hash = await hashPassword(d.password);
    const info = (await ctx.db.prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, 'admin')").run(d.username, d.displayName, hash));
    const user = { id: Number(info.lastInsertRowid), username: d.username, displayName: d.displayName, role: "admin" as const, mustChangePassword: false };
    (await audit(ctx.db, user, "auth.setup", "user", user.id));
    const s = (await createSession(ctx.db, user.id));
    setSessionCookie(res, s.token, s.maxAgeMs);
    res.status(201).json({ user });
  });

  r.post("/auth/login", async (req, res) => {
    const d = z.object({ username: z.string().trim().min(1), password: z.string().min(1) }).parse(req.body);
    const result = await attemptLogin(ctx.db, d.username, d.password);
    if (!result.ok) throw new HttpError(401, result.error);
    const s = (await createSession(ctx.db, result.user.id));
    setSessionCookie(res, s.token, s.maxAgeMs);
    (await audit(ctx.db, result.user, "auth.login", "user", result.user.id));
    res.json({ user: result.user });
  });

  r.post("/auth/logout", async (req, res) => {
    (await destroySession(ctx.db, req.sessionToken));
    if (req.user) (await audit(ctx.db, req.user, "auth.logout", "user", req.user.id));
    res.clearCookie(SESSION_COOKIE, { path: "/" });
    res.json({ ok: true });
  });

  r.post("/auth/change-password", requireAuth, async (req, res) => {
    const d = z.object({ currentPassword: z.string(), newPassword: z.string() }).parse(req.body);
    const row = (await ctx.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(req.user!.id)) as { password_hash: string };
    if (!(await verifyPassword(d.currentPassword, row.password_hash))) throw new HttpError(400, "Current password is incorrect");
    checkPassword(d.newPassword);
    if (d.newPassword === d.currentPassword) throw new HttpError(400, "Choose a different password");
    (await ctx.db.prepare("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?").run(await hashPassword(d.newPassword), req.user!.id));
    clearSessionCache(ctx.db, req.user!.id);
    (await destroyUserSessions(ctx.db, req.user!.id, req.sessionToken));
    (await audit(ctx.db, req.user!, "auth.change_password", "user", req.user!.id));
    res.json({ ok: true });
  });

  return r;
}

export function adminRoutes(ctx: Ctx) {
  const r = Router();

  // ---------- settings ----------
  r.get("/settings", async (_req, res) => res.json((await getSettings(ctx.db))));
  r.put("/settings", requirePerm("settings.write"), async (req, res) => {
    const s = settingsSchema.parse(req.body);
    s.paymentMethods = [...new Set(s.paymentMethods.map((m) => m.trim()).filter(Boolean))];
    if (s.clinic.logoDataUrl && !/^data:image\/(png|jpeg|webp);base64,/.test(s.clinic.logoDataUrl)) throw new HttpError(400, "Logo must be a PNG, JPEG or WebP image");
    if (s.clinic.stampDataUrl && !/^data:image\/(png|jpeg|webp);base64,/.test(s.clinic.stampDataUrl)) throw new HttpError(400, "Clinic stamp must be a PNG, JPEG or WebP image");
    (await saveSettings(ctx.db, s));
    (await audit(ctx.db, req.user!, "settings.update", "settings", null));
    res.json(s);
  });

  /** Sets the invoice/receipt/detailed_bill counter (e.g. when migrating from a paper register). */
  r.post("/settings/counters", requirePerm("settings.write"), async (req, res) => {
    const d = z.object({ kind: z.enum(["invoice", "receipt", "detailed_bill"]), scope: z.string().regex(/^(all|\d{4}-\d{2})$/), nextNumber: z.number().int().min(1).max(9_999_999) }).parse(req.body);
    const key = `seq:${d.kind}:${d.scope}`;
    (await ctx.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(d.nextNumber - 1)));
    (await audit(ctx.db, req.user!, "settings.counter", "settings", key, d));
    res.json({ ok: true });
  });

  // ---------- users ----------
  r.get("/users", requirePerm("users.manage"), async (_req, res) => {
    res.json((await ctx.db.prepare("SELECT id, username, display_name, role, active, must_change_password, last_login_at, created_at FROM users ORDER BY id").all()));
  });
  r.post("/users", requirePerm("users.manage"), async (req, res) => {
    const d = z.object({ username, displayName: z.string().trim().min(2).max(80), role: roleEnum, temporaryPassword: z.string() }).parse(req.body);
    checkPassword(d.temporaryPassword);
    if ((await ctx.db.prepare("SELECT 1 FROM users WHERE lower(username) = lower(?)").get(d.username))) throw new HttpError(409, "That username is taken");
    const info = (await ctx.db
      .prepare("INSERT INTO users (username, display_name, password_hash, role, must_change_password) VALUES (?, ?, ?, ?, 1)")
      .run(d.username, d.displayName, await hashPassword(d.temporaryPassword), d.role));
    (await audit(ctx.db, req.user!, "user.create", "user", Number(info.lastInsertRowid), { username: d.username, role: d.role }));
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });
  r.put("/users/:id", requirePerm("users.manage"), async (req, res) => {
    const uid = Number(req.params.id);
    const d = z.object({ displayName: z.string().trim().min(2).max(80), role: roleEnum, active: z.boolean(), resetPassword: z.string().optional() }).parse(req.body);
    const target = (await ctx.db.prepare("SELECT role, active FROM users WHERE id = ?").get(uid)) as { role: string; active: number } | undefined;
    if (!target) throw new HttpError(404, "User not found");
    const otherAdmins = ((await ctx.db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin' AND active=1 AND id != ?").get(uid)) as { c: number }).c;
    if (target.role === "admin" && (d.role !== "admin" || !d.active) && otherAdmins === 0) throw new HttpError(409, "At least one active admin account is required");
    (await ctx.db.prepare("UPDATE users SET display_name = ?, role = ?, active = ? WHERE id = ?").run(d.displayName, d.role, d.active ? 1 : 0, uid));
    if (d.resetPassword) {
      checkPassword(d.resetPassword);
      (await ctx.db.prepare("UPDATE users SET password_hash = ?, must_change_password = 1, failed_attempts = 0, locked_until = NULL WHERE id = ?").run(await hashPassword(d.resetPassword), uid));
    }
    clearSessionCache(ctx.db, uid);
    if (!d.active || d.resetPassword) (await destroyUserSessions(ctx.db, uid));
    (await audit(ctx.db, req.user!, "user.update", "user", uid, { role: d.role, active: d.active, passwordReset: !!d.resetPassword }));
    res.json({ ok: true });
  });

  // ---------- audit ----------
  r.get("/audit", requirePerm("audit.read"), async (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 1000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const q = String(req.query.q ?? "").trim();
    const rows = q
      ? (await ctx.db.prepare("SELECT * FROM audit_log WHERE action LIKE ? OR username LIKE ? OR entity_id = ? ORDER BY id DESC LIMIT ? OFFSET ?").all(`%${q}%`, `%${q}%`, q, limit, offset))
      : (await ctx.db.prepare("SELECT * FROM audit_log ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset));
    res.json(rows);
  });

  // ---------- backups (online snapshots + downloadable file) ----------
  r.use("/backups", requirePerm("backups.manage"));

  r.get("/backups/status", async (_req, res) => {
    const [lastBackupAt, lastError, snapshots] = await Promise.all([
      getKV(ctx.db, "last_backup_at"),
      getKV(ctx.db, "last_backup_error"),
      listSnapshots(ctx.db),
    ]);
    res.json({
      lastBackupAt,
      lastError,
      keep: SNAPSHOT_KEEP,
      snapshots,
    });
  });

  /** Full backup as a downloadable JSON file. */
  r.get("/backups/download", async (req, res) => {
    const doc = await exportAll(ctx.db);
    await audit(ctx.db, req.user!, "backup.download", "backup", null, doc.counts);
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Content-Disposition", `attachment; filename="namma-physio-billing-backup-${doc.exportedAt.slice(0, 10)}.json"`);
    res.send(JSON.stringify(doc));
  });

  r.get("/backups/snapshots/:id/download", async (req, res) => {
    const id = Number(req.params.id);
    try {
      const doc = await snapshotDoc(ctx.db, id);
      await audit(ctx.db, req.user!, "backup.download", "backup", `snapshot:${id}`);
      res.setHeader("Content-Type", "application/json");
      res.setHeader("Content-Disposition", `attachment; filename="namma-physio-billing-snapshot-${id}-${doc.exportedAt.slice(0, 10)}.json"`);
      res.send(JSON.stringify(doc));
    } catch (e) {
      if (e instanceof BackupError) throw new HttpError(404, e.message);
      throw e;
    }
  });

  r.post("/backups", async (req, res) => {
    const s = await createSnapshot(ctx, "manual");
    await audit(ctx.db, req.user!, "backup.create", "backup", s.id, { size: s.size });
    res.status(201).json(s);
  });

  /** Restore from a stored snapshot ({ snapshotId }) or an uploaded backup file ({ data }). */
  r.post("/backups/restore", express.json({ limit: "25mb" }), async (req, res) => {
    const d = z.object({ snapshotId: z.number().int().positive().optional(), data: z.unknown().optional(), adminPassword: z.string() }).parse(req.body);
    await confirmAdminPassword(ctx, req.user!.id, d.adminPassword);
    const user = req.user!;
    try {
      const doc = d.snapshotId ? await snapshotDoc(ctx.db, d.snapshotId) : d.data;
      if (!doc) throw new BackupError("Choose a snapshot or a backup file");
      const out = await restoreFromDoc(ctx, doc);
      await audit(ctx.db, user, "backup.restore", "backup", d.snapshotId ? `snapshot:${d.snapshotId}` : "file", { safetySnapshotId: out.safetySnapshotId, at: nowIso() });
      res.json({ ok: true, ...out });
    } catch (e) {
      if (e instanceof BackupError) throw new HttpError(422, e.message);
      throw e;
    }
  });

  return r;
}

async function confirmAdminPassword(ctx: Ctx, userId: number, pw: string) {
  const row = (await ctx.db.prepare("SELECT password_hash FROM users WHERE id = ?").get(userId)) as { password_hash: string };
  if (!(await verifyPassword(pw, row.password_hash))) throw new HttpError(403, "Your password is incorrect");
}
