import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { ZodError } from "zod";
import { BillingError } from "../shared/billing";
import { requireAuth, sessionMiddleware } from "./auth";
import { createSnapshot, isDue, startScheduler } from "./backup";
import { aesSecretStore, plainSecretStore, type Ctx, type SecretStore } from "./context";
import { openDatabase } from "./db";
import { getSyncToken, startInquirySync, syncInquiriesNow } from "./inquiry-sync";
import { getKV } from "./settings";
import { adminRoutes, authRoutes } from "./routes/admin";
import { assistantRoutes } from "./routes/assistant";
import { coreRoutes, HttpError } from "./routes/core";
import { detailedBillAndSignatureRoutes } from "./routes/detailed-bills";
import { inquiryRoutes, inquiryWebhookRoutes } from "./routes/inquiries";
import { reportRoutes } from "./routes/reports";

export const HOST = "127.0.0.1";

export type ServerOptions = {
  dataDir: string;
  port?: number; // 0 = random free port
  staticDir?: string | null; // built UI; omitted in development (Vite serves it)
  secretStore?: SecretStore;
  scheduler?: boolean;
  inquirySync?: boolean;
  inquirySyncIntervalMs?: number;
  log?: (msg: string) => void;
};

export async function createContext(dataDir: string | null, secretStore: SecretStore = plainSecretStore): Promise<Ctx> {
  return { db: await openDatabase(dataDir), dataDir, secretStore };
}

/** Online deployment (Vercel): origins that may use the app, from NPB_PUBLIC_ORIGIN (comma-separated). */
function onlineOrigins(): string[] {
  return (process.env.NPB_PUBLIC_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

export function createApp(ctx: Ctx, opts: { staticDir?: string | null; allowedPorts: () => number[]; online?: boolean }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("etag", false);
  const online = !!opts.online;
  const origins = online ? onlineOrigins() : [];
  const hostOk = (host: string) =>
    online ? origins.some((o) => new URL(o).host === host) : opts.allowedPorts().some((p) => host === `127.0.0.1:${p}` || host === `localhost:${p}`);
  const originOk = (origin: string) =>
    online ? origins.includes(origin) : opts.allowedPorts().some((p) => origin === `http://127.0.0.1:${p}` || origin === `http://localhost:${p}`);

  // 1) Only accept requests addressed to our own host (blocks DNS-rebinding / foreign hosts).
  app.use((req, res, next) => {
    // The daily job is authenticated by CRON_SECRET and may arrive on Vercel's internal host.
    if (online && req.path === "/api/cron/daily") return next();
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").toLowerCase();
    if (!hostOk(host)) return void res.status(421).send("Misdirected request");
    next();
  });

  // 2) Security headers. No third-party resources, no analytics.
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (online) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  });

  const api = express.Router();
  api.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  // 3) CSRF: state-changing requests must come from our own origin.
  api.use((req, res, next) => {
    if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
    const origin = req.headers.origin;
    if (origin) {
      if (!originOk(origin)) return void res.status(403).json({ error: "Cross-origin request blocked" });
    } else if (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") {
      return void res.status(403).json({ error: "Cross-site request blocked" });
    }
    next();
  });
  // Daily job (Vercel Cron sends "Authorization: Bearer $CRON_SECRET"): backup snapshot + website booking sync.
  api.get("/cron/daily", async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (!secret || req.headers.authorization !== `Bearer ${secret}`) return void res.status(401).json({ error: "Unauthorized" });
    const out: Record<string, unknown> = {};
    if (isDue(await getKV(ctx.db, "last_backup_at"))) out.backup = await createSnapshot(ctx, "scheduled");
    if (await getSyncToken(ctx)) out.inquiries = await syncInquiriesNow(ctx).catch((e: Error) => ({ error: e.message }));
    res.json({ ok: true, ...out });
  });
  api.use((req, res, next) => (req.path === "/backups/restore" ? next() : express.json({ limit: "2mb" })(req, res, next)));
  api.use(inquiryWebhookRoutes(ctx));
  api.use(sessionMiddleware(ctx));
  api.use(authRoutes(ctx));
  api.use(requireAuth);
  api.use(coreRoutes(ctx));
  api.use(detailedBillAndSignatureRoutes(ctx));
  api.use(inquiryRoutes(ctx));
  api.use(reportRoutes(ctx));
  api.use(assistantRoutes(ctx));
  api.use(adminRoutes(ctx));
  api.use((_req, res) => void res.status(404).json({ error: "Not found" }));
  api.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    void _next;
    if (err instanceof ZodError) {
      const first = err.issues[0];
      return void res.status(400).json({ error: first ? `${first.path.join(".") ? first.path.join(".") + ": " : ""}${first.message}` : "Invalid input", issues: err.issues });
    }
    if (err instanceof HttpError) return void res.status(err.status).json({ error: err.message });
    if (err instanceof BillingError) return void res.status(400).json({ error: err.message });
    if (err && typeof err === "object" && "type" in err && (err as { type: string }).type === "entity.parse.failed") return void res.status(400).json({ error: "Invalid request body" });
    console.error(err);
    res.status(500).json({ error: "Something went wrong. Your data has not been changed." });
  });
  app.use("/api", api);

  if (opts.staticDir && fs.existsSync(opts.staticDir)) {
    app.use(express.static(opts.staticDir, { index: false, maxAge: "1h" }));
    // SPA fallback
    app.use((req, res, next) => {
      if (req.method !== "GET") return next();
      res.sendFile(path.join(opts.staticDir!, "index.html"));
    });
  }
  return app;
}

/** Starts the local server bound to 127.0.0.1 ONLY. Never 0.0.0.0. */
export async function startServer(opts: ServerOptions) {
  const ctx = await createContext(opts.dataDir, opts.secretStore);
  const ports: number[] = [];
  const app = createApp(ctx, { staticDir: opts.staticDir, allowedPorts: () => ports });
  const server = await new Promise<import("node:http").Server>((resolve, reject) => {
    const s = app.listen(opts.port ?? 0, HOST, () => resolve(s));
    s.on("error", reject);
  });
  const port = (server.address() as AddressInfo).port;
  ports.push(port);
  if (process.env.NPB_DEV_UI_PORT) ports.push(Number(process.env.NPB_DEV_UI_PORT)); // Vite dev proxy
  const stopScheduler = opts.scheduler === false ? () => {} : startScheduler(ctx, opts.log);
  const enableInquirySync = opts.inquirySync ?? opts.scheduler !== false;
  const stopInquirySync = enableInquirySync ? startInquirySync(ctx, { intervalMs: opts.inquirySyncIntervalMs, log: opts.log }) : () => {};
  return {
    ctx,
    port,
    url: `http://${HOST}:${port}`,
    async close() {
      stopScheduler();
      stopInquirySync();
      await new Promise((r) => server.close(r));
      await ctx.db.close();
    },
  };
}

let onlineApp: Promise<express.Express> | null = null;

/**
 * The online app used by the Vercel function (api/index.ts). Requires DATABASE_URL (Neon),
 * NPB_PUBLIC_ORIGIN (e.g. https://namma-physio-billing.vercel.app) and NPB_SECRET_KEY.
 */
/**
 * Signatures loaded straight into the database (e.g. by an administrator) may be
 * stored as "plain:" base64. Online, re-save them AES-encrypted so nothing sits
 * unencrypted at rest. Safe to run on every start: it only touches plain rows.
 */
export async function encryptPlainSignatures(ctx: Ctx): Promise<number> {
  if (!ctx.secretStore.available) return 0;
  const rows = (await ctx.db
    .prepare("SELECT id, image_cipher FROM saved_signatures WHERE image_cipher LIKE 'plain:%'")
    .all()) as { id: number; image_cipher: string }[];
  for (const r of rows) {
    const image = ctx.secretStore.decrypt(r.image_cipher);
    await ctx.db
      .prepare("UPDATE saved_signatures SET image_cipher = ? WHERE id = ? AND image_cipher = ?")
      .run(ctx.secretStore.encrypt(image), r.id, r.image_cipher);
  }
  return rows.length;
}

export function getOnlineApp(): Promise<express.Express> {
  onlineApp ??= (async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
    if (!onlineOrigins().length) throw new Error("NPB_PUBLIC_ORIGIN is not set");
    const key = process.env.NPB_SECRET_KEY;
    if (!key) throw new Error("NPB_SECRET_KEY is not set");
    const ctx = await createContext(null, aesSecretStore(key));
    await encryptPlainSignatures(ctx);
    return createApp(ctx, { staticDir: null, allowedPorts: () => [], online: true });
  })().catch((e) => {
    onlineApp = null;
    throw e;
  });
  return onlineApp;
}
