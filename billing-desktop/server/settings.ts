import { z } from "zod";
import type { DB } from "./db";

export const settingsSchema = z.object({
  clinic: z.object({
    name: z.string().min(1).max(120),
    tagline: z.string().max(160),
    address: z.string().max(400),
    phone: z.string().max(40),
    email: z.string().max(120),
    gstin: z.string().max(20),
    registrationNote: z.string().max(200),
    logoDataUrl: z.string().max(700_000).nullable(),
    stampDataUrl: z.string().max(700_000).nullable().optional().default(null),
    signerName: z.string().max(120).optional().default("Sunil Kumar"),
    signerQualification: z.string().max(160).optional().default(""),
  }),
  invoice: z.object({
    prefix: z.string().min(1).max(12).regex(/^[A-Za-z0-9-]+$/, "Letters, numbers and hyphens only"),
    receiptPrefix: z.string().min(1).max(12).regex(/^[A-Za-z0-9-]+$/, "Letters, numbers and hyphens only"),
    detailedBillPrefix: z
      .string()
      .min(1)
      .max(16)
      .regex(/^[A-Za-z0-9-]+$/, "Letters, numbers and hyphens only")
      .optional()
      .default("NPC-DB"),
    defaultSessionChargePaise: z.number().int().min(0).max(10_000_000).optional().default(50_000),
    padding: z.number().int().min(3).max(8),
    resetEachFinancialYear: z.boolean(),
    footerNote: z.string().max(500),
    terms: z.string().max(1000),
    showSignature: z.boolean(),
    showStamp: z.boolean(),
    /** Sign & stamp: apply the doctor's saved signature automatically when he prints or shares a bill. */
    autoSign: z.boolean().optional().default(true),
    defaultFormat: z.enum(["a4", "receipt"]),
    /** Print on the clinic's pre-printed letterhead pad: no clinic name/address/footer, content kept between the margins. */
    letterhead: z
      .object({
        enabled: z.boolean(),
        topMm: z.number().int().min(0).max(120),
        bottomMm: z.number().int().min(0).max(120),
      })
      .optional()
      .default({ enabled: true, topMm: 45, bottomMm: 48 }),
  }),
  tax: z.object({
    enabled: z.boolean(),
    label: z.string().max(20),
    defaultRateBp: z.number().int().min(0).max(5000),
    note: z.string().max(200),
  }),
  paymentMethods: z.array(z.string().min(1).max(40)).min(1).max(20),
  physiotherapists: z.array(z.string().min(1).max(80)).max(30),
  backup: z.object({
    schedule: z.enum(["off", "daily", "every6h", "every12h"]),
    dailyTime: z.string().regex(/^\d{2}:\d{2}$/),
    destinations: z.array(z.string().max(500)).max(4),
    keep: z.number().int().min(3).max(365),
    encrypt: z.boolean(),
  }),
  privacy: z.object({
    retentionYears: z.number().int().min(1).max(50),
  }),
});

export type Settings = z.infer<typeof settingsSchema>;

export const defaultSettings: Settings = {
  clinic: {
    name: "Namma Physiotherapy Centre",
    tagline: "Physiotherapy & Rehabilitation",
    address: "1st Cross, No. 5, Jambusawari Dinne Main Road, Kothnur, Royal County, 8th Phase, J. P. Nagar, Bengaluru, Karnataka 560083",
    phone: "+91 99164 53616",
    email: "",
    gstin: "",
    registrationNote: "",
    logoDataUrl: null,
    stampDataUrl: null,
    signerName: "Dr. Sunil Kumar PT",
    signerQualification: "",
  },
  invoice: {
    prefix: "NPC",
    receiptPrefix: "RCPT",
    detailedBillPrefix: "NPC-DB",
    defaultSessionChargePaise: 50_000, // ₹500 default session charge
    padding: 4,
    resetEachFinancialYear: true,
    footerNote: "Thank you for choosing Namma Physiotherapy Centre. Wishing you a smooth recovery.",
    terms: "This is a computer-generated physiotherapy billing document.",
    showSignature: true,
    showStamp: true,
    autoSign: true,
    defaultFormat: "a4",
    letterhead: { enabled: true, topMm: 45, bottomMm: 48 },
  },
  tax: { enabled: false, label: "GST", defaultRateBp: 0, note: "" },
  paymentMethods: ["Cash", "UPI", "Bank transfer", "Card"],
  physiotherapists: ["Sunil Kumar"],
  backup: { schedule: "daily", dailyTime: "20:00", destinations: [], keep: 30, encrypt: true },
  privacy: { retentionYears: 7 },
};

const KEY = "app_settings";
const SETTINGS_CACHE_TTL_MS = 30_000;
const settingsCache = new WeakMap<DB, { value: Settings; until: number }>();

export function clearSettingsCache(db: DB) {
  settingsCache.delete(db);
}

export async function getSettings(db: DB): Promise<Settings> {
  const hit = settingsCache.get(db);
  if (hit && hit.until > Date.now()) return hit.value;
  const row = (await db.prepare("SELECT value FROM settings WHERE key = ?").get(KEY)) as { value: string } | undefined;
  let resolved: Settings;
  if (!row) {
    resolved = structuredClone(defaultSettings);
  } else {
    const stored = JSON.parse(row.value);
    const merged = Object.fromEntries(
      Object.entries(defaultSettings).map(([k, v]) => [k, Array.isArray(v) ? stored[k] ?? v : { ...(v as object), ...(stored[k] ?? {}) }]),
    );
    const parsed = settingsSchema.safeParse(merged);
    resolved = parsed.success ? parsed.data : structuredClone(defaultSettings);
  }
  settingsCache.set(db, { value: resolved, until: Date.now() + SETTINGS_CACHE_TTL_MS });
  return resolved;
}

export async function saveSettings(db: DB, s: Settings) {
  (await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(KEY, JSON.stringify(s)));
  settingsCache.set(db, { value: s, until: Date.now() + SETTINGS_CACHE_TTL_MS });
}

/** Simple key/value state (counters, secrets, timestamps). */
export async function getKV(db: DB, key: string): Promise<string | null> {
  const row = (await db.prepare("SELECT value FROM settings WHERE key = ?").get(key)) as { value: string } | undefined;
  return row?.value ?? null;
}

export async function setKV(db: DB, key: string, value: string | null) {
  if (value === null) (await db.prepare("DELETE FROM settings WHERE key = ?").run(key));
  else (await db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value));
}
