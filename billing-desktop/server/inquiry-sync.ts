import crypto from "node:crypto";
import { z } from "zod";
import type {
  AppointmentInquiry,
  InquirySyncState,
  InquirySyncStatus,
  SessionUser,
  WebsiteInquiryStatus,
} from "../shared/types";
import { audit } from "./auth";
import type { Ctx } from "./context";
import { nowIso, type DB } from "./db";
import { HttpError } from "./routes/core";
import { getKV, getSettings, setKV } from "./settings";

export const DEFAULT_WEBSITE_URL = "https://nammaphysiocentre.in";

const KV_URL = "inquiry_sync_url";
const KV_TOKEN = "inquiry_sync_token";
const KV_CURSOR = "inquiry_sync_cursor";
const KV_UPDATED_SINCE = "inquiry_sync_updated_since";
const KV_LAST_SYNC = "inquiry_last_sync_at";

const websiteStatusEnum = z.enum([
  "pending_approval",
  "requested",
  "confirmed",
  "reschedule_proposed",
  "rescheduled",
  "declined",
  "rejected",
  "cancelled",
  "completed",
]);

export const remoteInquirySchema = z.object({
  id: z.number().int().nonnegative(),
  reference: z.string().trim().min(3).max(64),
  visit_type: z.enum(["clinic", "home"]),
  status: websiteStatusEnum.optional(),
  patient_name: z.string().trim().min(1).max(120),
  mobile: z.string().trim().min(5).max(30),
  email: z.string().max(160).nullable().optional(),
  address: z.string().max(500).nullable().optional(),
  locality: z.string().max(120).nullable().optional(),
  pin_code: z.string().max(20).nullable().optional(),
  preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  preferred_time: z.string().trim().min(1).max(120),
  requested_service: z.string().max(200).nullable().optional(),
  confirmed_date: z.string().max(20).nullable().optional(),
  confirmed_time: z.string().max(40).nullable().optional(),
  proposed_date: z.string().max(20).nullable().optional(),
  proposed_time: z.string().max(40).nullable().optional(),
  clinic_message: z.string().max(1000).nullable().optional(),
  reason: z.string().max(400).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  consent_at: z.string().min(1).max(64),
  created_at: z.string().min(1).max(64),
  updated_at: z.string().max(64).optional(),
});

export type RemoteInquiry = z.infer<typeof remoteInquirySchema>;

type RuntimeSync = {
  state: InquirySyncState;
  lastAttemptAt: string | null;
  lastAttemptMs: number;
  lastError: string | null;
  inFlight: Promise<{ added: number; status: InquirySyncStatus }> | null;
  pollerActive: boolean;
};

const runtimeMap = new WeakMap<Ctx, RuntimeSync>();

function runtime(ctx: Ctx): RuntimeSync {
  let rt = runtimeMap.get(ctx);
  if (!rt) {
    rt = { state: "idle", lastAttemptAt: null, lastAttemptMs: 0, lastError: null, inFlight: null, pollerActive: false };
    runtimeMap.set(ctx, rt);
  }
  return rt;
}

export function inferHhMmTime(raw: string | null | undefined): string {
  const s = (raw ?? "").trim();
  if (/^\d{2}:\d{2}$/.test(s)) return s;
  const ampm = /(\d{1,2}):(\d{2})\s*(am|pm)/i.exec(s);
  if (ampm) {
    let hh = Number(ampm[1]);
    const mm = ampm[2];
    const mer = ampm[3].toLowerCase();
    if (mer === "pm" && hh < 12) hh += 12;
    if (mer === "am" && hh === 12) hh = 0;
    return `${String(hh).padStart(2, "0")}:${mm}`;
  }
  const hhmm = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(s);
  if (hhmm) return `${hhmm[1].padStart(2, "0")}:${hhmm[2]}`;
  const lower = s.toLowerCase();
  if (lower.includes("early morning")) return "09:30";
  if (lower.includes("late morning")) return "10:30";
  if (lower.includes("early afternoon")) return "12:30";
  if (lower.includes("late afternoon")) return "15:30";
  if (lower.includes("evening")) return "17:30";
  return "10:00";
}

function normalizeKnownClinicOrigin(origin: string): string {
  const clean = origin.replace(/\/+$/, "");
  if (
    clean === "https://www.nammaphysiocentre.in" ||
    clean === "https://namma-physio-centre-psi.vercel.app"
  ) {
    return DEFAULT_WEBSITE_URL;
  }
  return clean;
}

export function validateWebsiteUrl(raw: string): string {
  const trimmed = raw.trim();
  const withProto = /^[a-zA-Z][a-zA-Z\d+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProto);
  } catch {
    throw new HttpError(400, "Enter a valid website URL (for example, https://nammaphysiocentre.in)");
  }
  const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new HttpError(400, "Website URL must use HTTPS to protect patient information");
  }
  parsed.hash = "";
  parsed.search = "";
  return normalizeKnownClinicOrigin(parsed.toString());
}

export async function getWebsiteUrl(ctx: Ctx): Promise<string> {
  const stored = await getKV(ctx.db, KV_URL);
  if (stored) return normalizeKnownClinicOrigin(stored);
  const envUrl = process.env.NPB_WEBSITE_URL?.trim();
  if (envUrl) {
    try {
      return validateWebsiteUrl(envUrl);
    } catch {
      return DEFAULT_WEBSITE_URL;
    }
  }
  return DEFAULT_WEBSITE_URL;
}

export async function getSyncToken(ctx: Ctx): Promise<string | null> {
  const stored = await getKV(ctx.db, KV_TOKEN);
  if (stored) {
    try {
      return ctx.secretStore.decrypt(stored);
    } catch {
      return null;
    }
  }
  const envToken = process.env.NPB_SYNC_TOKEN?.trim();
  return envToken && envToken.length >= 20 ? envToken : null;
}

async function getCursor(db: DB): Promise<number> {
  const v = Number((await getKV(db, KV_CURSOR)) ?? "0");
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

async function totalCount(db: DB): Promise<number> {
  return ((await db.prepare("SELECT COUNT(*) c FROM appointment_inquiries").get()) as { c: number }).c;
}

export async function getInquirySyncStatus(ctx: Ctx): Promise<InquirySyncStatus> {
  const rt = runtime(ctx);
  const [token, websiteUrl, lastSyncAt, totalInquiries] = await Promise.all([
    getSyncToken(ctx),
    getWebsiteUrl(ctx),
    getKV(ctx.db, KV_LAST_SYNC),
    totalCount(ctx.db),
  ]);
  const configured = !!token;
  const state: InquirySyncState = !configured ? "unconfigured" : rt.state === "unconfigured" ? "idle" : rt.state;
  return {
    configured,
    websiteUrl,
    state,
    lastSyncAt,
    lastAttemptAt: rt.lastAttemptAt,
    lastError: configured ? rt.lastError : null,
    totalInquiries,
  };
}

type DbInquiryRow = {
  id: number;
  remote_id: number | null;
  reference: string;
  visit_type: "clinic" | "home";
  website_status?: WebsiteInquiryStatus | null;
  patient_name: string;
  mobile: string;
  email: string | null;
  address: string | null;
  locality: string | null;
  pin_code: string | null;
  preferred_date: string;
  preferred_time: string;
  confirmed_date?: string | null;
  confirmed_time?: string | null;
  proposed_date?: string | null;
  proposed_time?: string | null;
  clinic_message?: string | null;
  linked_patient_id?: number | null;
  linked_appointment_id?: number | null;
  reason: string | null;
  notes: string | null;
  consent_at: string;
  submitted_at: string;
  synced_at: string;
};

function mapInquiryRow(r: DbInquiryRow): AppointmentInquiry {
  return {
    id: r.id,
    remoteId: r.remote_id,
    reference: r.reference,
    visitType: r.visit_type,
    websiteStatus: (r.website_status as WebsiteInquiryStatus | undefined) ?? "pending_approval",
    patientName: r.patient_name,
    mobile: r.mobile,
    email: r.email,
    address: r.address,
    locality: r.locality,
    pinCode: r.pin_code,
    preferredDate: r.preferred_date,
    preferredTime: r.preferred_time,
    confirmedDate: r.confirmed_date ?? null,
    confirmedTime: r.confirmed_time ?? null,
    proposedDate: r.proposed_date ?? null,
    proposedTime: r.proposed_time ?? null,
    clinicMessage: r.clinic_message ?? null,
    linkedPatientId: r.linked_patient_id != null ? Number(r.linked_patient_id) : null,
    linkedAppointmentId: r.linked_appointment_id != null ? Number(r.linked_appointment_id) : null,
    reason: r.reason,
    notes: r.notes,
    consentAt: r.consent_at,
    submittedAt: r.submitted_at,
    syncedAt: r.synced_at,
  };
}

export async function listLocalInquiries(
  db: DB,
  opts: { q?: string; visitType?: string; status?: string; limit?: number } = {},
): Promise<{ items: AppointmentInquiry[]; total: number }> {
  const q = (opts.q ?? "").trim();
  const visitType = opts.visitType === "clinic" || opts.visitType === "home" ? opts.visitType : "";
  const status = (opts.status ?? "").trim();
  const limit = Math.min(500, Math.max(1, Number(opts.limit) || 200));

  const clauses: string[] = [];
  const params: unknown[] = [];

  if (visitType) {
    clauses.push("visit_type = ?");
    params.push(visitType);
  }
  if (status === "pending") {
    clauses.push("website_status IN ('pending_approval', 'requested', 'reschedule_proposed', 'rescheduled')");
  } else if (status) {
    clauses.push("website_status = ?");
    params.push(status);
  }
  if (q) {
    const like = `%${q}%`;
    clauses.push(
      "(patient_name LIKE ? OR mobile LIKE ? OR reference LIKE ? OR IFNULL(locality, '') LIKE ? OR IFNULL(reason, '') LIKE ? OR IFNULL(email, '') LIKE ?)",
    );
    params.push(like, like, like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const [countRow, rows] = await Promise.all([
    db.prepare(`SELECT COUNT(*) c FROM appointment_inquiries ${where}`).get(...params) as Promise<{ c: number }>,
    db
      .prepare(
        `SELECT * FROM appointment_inquiries ${where}
         ORDER BY submitted_at DESC, COALESCE(remote_id, 0) DESC, id DESC
         LIMIT ?`,
      )
      .all(...params, limit) as Promise<DbInquiryRow[]>,
  ]);

  return {
    total: Number(countRow.c),
    items: rows.map(mapInquiryRow),
  };
}

async function nextPatientCodeInTx(db: DB): Promise<string> {
  for (;;) {
    const cur = await getKV(db, "seq:patient");
    const n = (cur ? Number(cur) : 0) + 1;
    await setKV(db, "seq:patient", String(n));
    const code = `NPC-P-${String(n).padStart(5, "0")}`;
    const clash = await db.prepare("SELECT 1 FROM patients WHERE patient_code = ?").get(code);
    if (!clash) return code;
  }
}

function fmtIndianMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, "").slice(-10);
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return mobile;
}

/**
 * Mirrors confirmed/completed (and updates cancelled/declined) website appointments
 * into the clinic's `appointments` calendar so approved bookings appear automatically
 * on Dashboard and Appointments without auto-enrolling unapproved inquiries.
 */
async function mirrorConfirmedWebsiteAppointment(db: DB, r: RemoteInquiry): Promise<void> {
  const webStatus = r.status ?? "pending_approval";
  const existingInq = (await db
    .prepare(
      "SELECT id, linked_patient_id, linked_appointment_id FROM appointment_inquiries WHERE reference = ?",
    )
    .get(r.reference)) as { id: number; linked_patient_id: number | null; linked_appointment_id: number | null } | undefined;
  if (!existingInq) return;

  const existingApptByRef = (await db
    .prepare("SELECT id, patient_id FROM appointments WHERE website_reference = ?")
    .get(r.reference)) as { id: number; patient_id: number } | undefined;

  if (webStatus === "declined" || webStatus === "rejected" || webStatus === "cancelled") {
    const apptId = existingApptByRef?.id ?? existingInq.linked_appointment_id;
    if (apptId) {
      await db.prepare("UPDATE appointments SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), apptId);
    }
    return;
  }

  if (webStatus !== "confirmed" && webStatus !== "completed") {
    return;
  }

  // 1. Resolve or create patient record for the confirmed appointment
  let patientId = existingApptByRef?.patient_id ?? existingInq.linked_patient_id ?? null;
  if (patientId) {
    const check = await db.prepare("SELECT id FROM patients WHERE id = ? AND anonymised_at IS NULL").get(patientId);
    if (!check) patientId = null;
  }
  if (!patientId) {
    const digits = r.mobile.replace(/\D/g, "").slice(-10);
    if (digits.length >= 8) {
      const matched = (await db
        .prepare(
          "SELECT id FROM patients WHERE anonymised_at IS NULL AND regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g') LIKE ? ORDER BY id DESC LIMIT 1",
        )
        .get(`%${digits}`)) as { id: number } | undefined;
      if (matched) patientId = Number(matched.id);
    }
  }
  if (!patientId) {
    const code = await nextPatientCodeInTx(db);
    const addr = [r.address, r.locality, r.pin_code ? `PIN ${r.pin_code}` : null].filter(Boolean).join(", ") || null;
    const pInfo = await db
      .prepare(
        `INSERT INTO patients (patient_code, name, phone, email, address, admin_notes, consent_recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        code,
        r.patient_name.trim(),
        fmtIndianMobile(r.mobile),
        r.email?.trim() || null,
        addr,
        `Confirmed website appointment ${r.reference}`,
        r.consent_at || nowIso(),
      );
    patientId = Number(pInfo.lastInsertRowid);
  }

  // 2. Upsert into appointments table
  const slotDate = (r.confirmed_date && /^\d{4}-\d{2}-\d{2}$/.test(r.confirmed_date) ? r.confirmed_date : r.preferred_date);
  const slotTime = inferHhMmTime(r.confirmed_time || r.preferred_time);
  const apptStatus = webStatus === "completed" ? "completed" : "confirmed";
  const settings = await getSettings(db);
  const physio = settings.physiotherapists[0] ?? "Dr. Sunil Kumar PT";
  const serviceReason = r.requested_service ?? r.reason ?? null;
  const noteSummary = [`Website ${r.reference}`, serviceReason, r.notes].filter(Boolean).join(" · ").slice(0, 950);

  let appointmentId = existingApptByRef?.id ?? existingInq.linked_appointment_id ?? null;
  if (appointmentId) {
    await db
      .prepare(
        `UPDATE appointments
         SET patient_id = ?, visit_type = ?, date = ?, time = ?, status = ?, notes = ?, website_reference = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(patientId, r.visit_type, slotDate, slotTime, apptStatus, noteSummary, r.reference, nowIso(), appointmentId);
  } else {
    const aInfo = await db
      .prepare(
        `INSERT INTO appointments (patient_id, visit_type, date, time, physiotherapist, status, notes, website_reference)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(patientId, r.visit_type, slotDate, slotTime, physio, apptStatus, noteSummary, r.reference);
    appointmentId = Number(aInfo.lastInsertRowid);
  }

  await db
    .prepare("UPDATE appointment_inquiries SET linked_patient_id = ?, linked_appointment_id = ? WHERE id = ?")
    .run(patientId, appointmentId, existingInq.id);
}

/** Idempotently stores website inquiries and mirrors confirmed appointments into the clinic calendar. */
export async function upsertRemoteInquiries(db: DB, items: RemoteInquiry[]): Promise<number> {
  if (items.length === 0) return 0;
  const existsStmt = db.prepare("SELECT 1 FROM appointment_inquiries WHERE reference = ?");
  const upsertStmt = db.prepare(`
    INSERT INTO appointment_inquiries
      (remote_id, reference, visit_type, website_status, patient_name, mobile, email,
       address, locality, pin_code, preferred_date, preferred_time,
       confirmed_date, confirmed_time, proposed_date, proposed_time, clinic_message,
       reason, notes, consent_at, submitted_at, remote_updated_at, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(reference) DO UPDATE SET
      remote_id = COALESCE(excluded.remote_id, appointment_inquiries.remote_id),
      website_status = excluded.website_status,
      confirmed_date = COALESCE(excluded.confirmed_date, appointment_inquiries.confirmed_date),
      confirmed_time = COALESCE(excluded.confirmed_time, appointment_inquiries.confirmed_time),
      proposed_date = excluded.proposed_date,
      proposed_time = excluded.proposed_time,
      clinic_message = COALESCE(excluded.clinic_message, appointment_inquiries.clinic_message),
      reason = COALESCE(excluded.reason, appointment_inquiries.reason),
      remote_updated_at = COALESCE(excluded.remote_updated_at, appointment_inquiries.remote_updated_at),
      synced_at = excluded.synced_at
  `);

  let added = 0;
  await db.transaction(async () => {
    for (const r of items) {
      const seen = await existsStmt.get(r.reference);
      const effectiveReason = r.reason ?? r.requested_service ?? null;
      await upsertStmt.run(
        r.id || null,
        r.reference,
        r.visit_type,
        r.status ?? "pending_approval",
        r.patient_name,
        r.mobile,
        r.email ?? null,
        r.address ?? null,
        r.locality ?? null,
        r.pin_code ?? null,
        r.preferred_date,
        r.preferred_time,
        r.confirmed_date ?? null,
        r.confirmed_time ?? null,
        r.proposed_date ?? null,
        r.proposed_time ?? null,
        r.clinic_message ?? null,
        effectiveReason,
        r.notes ?? null,
        r.consent_at,
        r.created_at,
        r.updated_at ?? r.created_at,
        nowIso(),
      );
      await mirrorConfirmedWebsiteAppointment(db, r);
      if (!seen) added++;
    }
  })();
  return added;
}

/** Follows redirects while preserving Authorization header across apex/www clinic hosts. */
async function fetchWithBearer(url: string, token: string, init: RequestInit = {}): Promise<Response> {
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string> | undefined),
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
  };
  let currentUrl = url;
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(currentUrl, { ...init, headers, redirect: "manual" });
    if ([301, 302, 307, 308].includes(res.status)) {
      const loc = res.headers.get("location");
      if (!loc) return res;
      const resolved = new URL(loc, currentUrl);
      if (resolved.protocol !== "https:" && resolved.hostname !== "127.0.0.1" && resolved.hostname !== "localhost") {
        return res;
      }
      currentUrl = resolved.toString();
      continue;
    }
    return res;
  }
  return fetch(currentUrl, { ...init, headers });
}

const syncResponseSchema = z.object({
  inquiries: z.array(remoteInquirySchema),
  nextCursor: z.number().int().nonnegative(),
  maxUpdatedAt: z.string().nullable().optional(),
  hasMore: z.boolean().optional(),
});

export async function syncInquiriesNow(ctx: Ctx): Promise<{ added: number; status: InquirySyncStatus }> {
  const rt = runtime(ctx);
  if (rt.inFlight) return rt.inFlight;

  const task = (async () => {
    const token = await getSyncToken(ctx);
    if (!token) {
      rt.state = "unconfigured";
      rt.lastError = null;
      return { added: 0, status: await getInquirySyncStatus(ctx) };
    }

    const websiteUrl = await getWebsiteUrl(ctx);
    rt.state = "syncing";
    rt.lastAttemptAt = nowIso();
    rt.lastAttemptMs = Date.now();

    let totalAdded = 0;
    let cursor = await getCursor(ctx.db);
    let updatedSince = await getKV(ctx.db, KV_UPDATED_SINCE);

    try {
      for (let page = 0; page < 25; page++) {
        const qs = new URLSearchParams({
          after_id: String(cursor),
          limit: "200",
          ...(updatedSince ? { updated_since: updatedSince } : {}),
        });
        const res = await fetchWithBearer(`${websiteUrl}/api/inquiries/sync?${qs.toString()}`, token, {
          method: "GET",
          signal: AbortSignal.timeout(12_000),
        });

        if (res.status === 401 || res.status === 403) {
          rt.state = "auth_error";
          rt.lastError = "Sync credentials were rejected by the website. Reconnect in Sync settings.";
          return { added: totalAdded, status: await getInquirySyncStatus(ctx) };
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          rt.state = "error";
          rt.lastError = body?.error ?? `Website returned HTTP ${res.status}`;
          return { added: totalAdded, status: await getInquirySyncStatus(ctx) };
        }

        const payload = syncResponseSchema.parse(await res.json());
        totalAdded += await upsertRemoteInquiries(ctx.db, payload.inquiries);

        const prevCursor = cursor;
        const nextCursor = Math.max(cursor, payload.nextCursor);
        if (nextCursor > cursor) {
          cursor = nextCursor;
          await setKV(ctx.db, KV_CURSOR, String(cursor));
        }
        if (payload.maxUpdatedAt && (!updatedSince || payload.maxUpdatedAt > updatedSince)) {
          updatedSince = payload.maxUpdatedAt;
          await setKV(ctx.db, KV_UPDATED_SINCE, updatedSince);
        }

        if (!payload.hasMore || payload.inquiries.length === 0 || nextCursor <= prevCursor) {
          break;
        }
      }

      await setKV(ctx.db, KV_LAST_SYNC, nowIso());
      rt.state = "idle";
      rt.lastError = null;
      return { added: totalAdded, status: await getInquirySyncStatus(ctx) };
    } catch (e) {
      if (e instanceof z.ZodError) {
        rt.state = "error";
        rt.lastError = "Unexpected sync response format from website.";
      } else {
        rt.state = "offline";
        rt.lastError = "Offline — pending website inquiries will sync automatically when internet reconnects.";
      }
      return { added: totalAdded, status: await getInquirySyncStatus(ctx) };
    }
  })();

  rt.inFlight = task.finally(() => {
    rt.inFlight = null;
  });
  return rt.inFlight;
}

/**
 * Throttled sync helper for serverless & active views: pulls new/updated website
 * bookings at most once every `minIntervalMs` without blocking fast responses.
 */
export async function maybeSyncInquiriesThrottled(ctx: Ctx, minIntervalMs = 15_000): Promise<void> {
  const rt = runtime(ctx);
  if (rt.inFlight) {
    await Promise.race([
      rt.inFlight.catch(() => null),
      new Promise((r) => setTimeout(r, 1800)),
    ]);
    return;
  }
  if (rt.pollerActive || Date.now() - rt.lastAttemptMs < minIntervalMs) return;
  const token = await getSyncToken(ctx);
  if (!token) return;
  // Wait up to 1.8s so newly booked appointments show up immediately, otherwise continue in background
  await Promise.race([
    syncInquiriesNow(ctx).catch(() => null),
    new Promise((r) => setTimeout(r, 1800)),
  ]);
}

function inferPublicWebhookUrl(): string | undefined {
  const origins = (process.env.NPB_PUBLIC_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => s.startsWith("https://"));
  return origins[0] ? `${origins[0]}/api/inquiries/webhook` : undefined;
}

export async function connectWebsiteSync(
  ctx: Ctx,
  input: { websiteUrl: string; password?: string; token?: string },
  actor: SessionUser,
): Promise<{ added: number; status: InquirySyncStatus }> {
  const websiteUrl = validateWebsiteUrl(input.websiteUrl);
  let syncToken = input.token?.trim() ?? "";

  if (syncToken) {
    if (syncToken.length < 20) throw new HttpError(400, "Sync token must be at least 20 characters");
    let checkRes: Response;
    try {
      checkRes = await fetchWithBearer(`${websiteUrl}/api/inquiries/sync?after_id=0&limit=1`, syncToken, {
        method: "GET",
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new HttpError(502, "Could not reach the website. Check your internet connection and URL.");
    }
    if (checkRes.status === 401 || checkRes.status === 403) {
      throw new HttpError(400, "The website rejected this sync token. Use the Pair with admin password option and type the website /admin password.");
    }
    if (!checkRes.ok) {
      const errBody = (await checkRes.json().catch(() => null)) as { error?: string } | null;
      throw new HttpError(502, errBody?.error ?? `Website returned HTTP ${checkRes.status}`);
    }
  } else if (input.password?.trim()) {
    let pairRes: Response;
    try {
      pairRes = await fetch(`${websiteUrl}/api/inquiries/pair`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          password: input.password,
          deviceLabel: (await getSettings(ctx.db)).clinic.name,
          webhookUrl: inferPublicWebhookUrl(),
        }),
        signal: AbortSignal.timeout(12_000),
      });
    } catch {
      throw new HttpError(502, "Could not reach the website. Check your internet connection and URL.");
    }
    const body = (await pairRes.json().catch(() => null)) as { token?: string; error?: string } | null;
    if (!pairRes.ok || !body?.token) {
      throw new HttpError(400, pairRes.status === 401 ? "Wrong website admin password. Type the password you use to log in at your website /admin page (not a long code)." : body?.error ?? "Could not pair with the website");
    }
    syncToken = body.token;
  } else {
    throw new HttpError(400, "Provide either the website admin password or a sync token");
  }

  await setKV(ctx.db, KV_URL, websiteUrl);
  await setKV(ctx.db, KV_TOKEN, ctx.secretStore.encrypt(syncToken));
  await setKV(ctx.db, KV_CURSOR, "0");
  await setKV(ctx.db, KV_UPDATED_SINCE, null);

  const rt = runtime(ctx);
  rt.state = "idle";
  rt.lastError = null;
  rt.lastAttemptMs = 0;

  await audit(ctx.db, actor, "inquiries.connect", "settings", KV_URL, { websiteUrl });
  return syncInquiriesNow(ctx);
}

/**
 * Sends an authenticated appointment decision (confirm, decline, cancel, complete)
 * to the connected clinic website so the website updates its record, syncs Google Calendar,
 * and sends the official patient confirmation/update email.
 */
export async function decideWebsiteInquiry(
  ctx: Ctx,
  actor: SessionUser,
  input: {
    reference: string;
    decision: "confirm" | "decline" | "cancel" | "complete";
    date?: string;
    time?: string;
    durationMinutes?: number;
    message?: string | null;
  },
): Promise<{ ok: true; emailSent: boolean; emailNote: string | null; inquiry: AppointmentInquiry | null }> {
  const token = await getSyncToken(ctx);
  if (!token) {
    throw new HttpError(400, "Connect website synchronization first before approving website appointments.");
  }
  const websiteUrl = await getWebsiteUrl(ctx);

  let res: Response;
  try {
    res = await fetchWithBearer(`${websiteUrl}/api/inquiries/decide`, token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        reference: input.reference,
        decision: input.decision,
        date: input.date,
        time: input.time,
        durationMinutes: input.durationMinutes,
        message: input.message ?? null,
        actor: actor.displayName,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new HttpError(502, "Could not reach nammaphysiocentre.in right now. Check internet connectivity and try again.");
  }

  const body = (await res.json().catch(() => null)) as {
    ok?: boolean;
    error?: string;
    inquiry?: unknown;
    emailSent?: boolean;
    emailNote?: string | null;
  } | null;

  if (!res.ok || !body?.ok) {
    throw new HttpError(res.status >= 400 && res.status < 600 ? res.status : 502, body?.error ?? "Website could not process appointment decision.");
  }

  const parsedRemote = remoteInquirySchema.safeParse(body.inquiry);
  if (parsedRemote.success) {
    await upsertRemoteInquiries(ctx.db, [parsedRemote.data]);
  }

  await audit(ctx.db, actor, `inquiries.${input.decision}`, "appointment_inquiry", input.reference, {
    date: input.date,
    time: input.time,
    emailSent: Boolean(body.emailSent),
  });

  const updatedLocal = await listLocalInquiries(ctx.db, { q: input.reference, limit: 1 });
  return {
    ok: true,
    emailSent: Boolean(body.emailSent),
    emailNote: body.emailNote ?? null,
    inquiry: updatedLocal.items[0] ?? null,
  };
}

export async function disconnectWebsiteSync(ctx: Ctx, actor: SessionUser): Promise<InquirySyncStatus> {
  await setKV(ctx.db, KV_TOKEN, null);
  const rt = runtime(ctx);
  rt.state = "unconfigured";
  rt.lastError = null;
  await audit(ctx.db, actor, "inquiries.disconnect", "settings", KV_URL);
  return await getInquirySyncStatus(ctx);
}

async function verifyBearerAgainstConfigured(ctx: Ctx, authHeader: string | undefined): Promise<boolean> {
  const configured = await getSyncToken(ctx);
  if (!configured || !authHeader) return false;
  const m = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!m) return false;
  const a = crypto.createHash("sha256").update(m[1], "utf8").digest();
  const b = crypto.createHash("sha256").update(configured, "utf8").digest();
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function receiveInquiryWebhook(
  ctx: Ctx,
  authHeader: string | undefined,
  body: unknown,
): Promise<{ added: number }> {
  if (!(await verifyBearerAgainstConfigured(ctx, authHeader))) {
    throw new HttpError(401, "Unauthorized webhook");
  }
  const parsed = z.object({ inquiry: remoteInquirySchema }).parse(body);
  const added = await upsertRemoteInquiries(ctx.db, [parsed.inquiry]);
  await setKV(ctx.db, KV_LAST_SYNC, nowIso());
  const rt = runtime(ctx);
  rt.state = "idle";
  rt.lastError = null;
  return { added };
}

export function startInquirySync(
  ctx: Ctx,
  opts: { intervalMs?: number; log?: (msg: string) => void } = {},
) {
  const rt = runtime(ctx);
  rt.pollerActive = true;
  const intervalMs = opts.intervalMs ?? 15_000;
  const tick = async () => {
    try {
      if (!(await getSyncToken(ctx))) return;
      const r = await syncInquiriesNow(ctx);
      if (r.added > 0 && opts.log) opts.log(`[inquiries] synchronized ${r.added} new website inquiry(s)`);
    } catch {
      // Database closed during shutdown or transient failure — next tick retries.
    }
  };
  const initial = setTimeout(tick, 600);
  initial.unref?.();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return () => {
    rt.pollerActive = false;
    clearTimeout(initial);
    clearInterval(timer);
  };
}
