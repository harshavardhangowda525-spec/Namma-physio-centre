import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "crypto";
import { decrypt, encrypt, oauthEncryptionConfigured } from "@/lib/crypto";
import { getToken, setToken, type SyncedInquiry } from "@/lib/db";

const PROVIDER = "inquiry_sync_tokens";
const WEBHOOK_PROVIDER = "billing_webhook_target";
const MAX_ACTIVE_TOKENS = 10;

type StoredSyncToken = {
  id: string;
  label: string;
  hash: string;
  createdAt: string;
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== 64 || bHex.length !== 64) return false;
  const a = Buffer.from(aHex, "hex");
  const b = Buffer.from(bHex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readStoredTokens(): Promise<StoredSyncToken[]> {
  try {
    const raw = await getToken(PROVIDER);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is StoredSyncToken =>
        !!x && typeof x.id === "string" && typeof x.hash === "string" && x.hash.length === 64,
    );
  } catch {
    return [];
  }
}

export function extractBearer(authHeader: string | null): string | null {
  if (!authHeader) return null;
  const m = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  return m && m[1].length >= 20 ? m[1] : null;
}

export async function verifySyncBearer(authHeader: string | null): Promise<boolean> {
  const token = extractBearer(authHeader);
  if (!token) return false;
  const candidateHash = sha256Hex(token);

  const envToken = process.env.INQUIRY_SYNC_TOKEN?.trim();
  if (envToken && envToken.length >= 20 && hashesEqual(candidateHash, sha256Hex(envToken))) {
    return true;
  }

  const stored = await readStoredTokens();
  let matched = false;
  for (const entry of stored) {
    if (hashesEqual(candidateHash, entry.hash)) matched = true;
  }
  return matched;
}

export async function issueSyncToken(label = "Clinic billing desktop", webhookUrl?: string): Promise<string> {
  const token = `npc_sync_${randomBytes(32).toString("base64url")}`;
  const existing = await readStoredTokens();
  const next: StoredSyncToken[] = [
    {
      id: randomBytes(6).toString("hex"),
      label: label.trim().slice(0, 80) || "Clinic billing desktop",
      hash: sha256Hex(token),
      createdAt: new Date().toISOString(),
    },
    ...existing,
  ].slice(0, MAX_ACTIVE_TOKENS);
  await setToken(PROVIDER, JSON.stringify(next));

  if (webhookUrl) {
    try {
      const parsed = new URL(webhookUrl.trim());
      const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
      if (parsed.protocol === "https:" || (parsed.protocol === "http:" && isLoopback)) {
        const payload = JSON.stringify({ url: parsed.toString(), token });
        const stored = oauthEncryptionConfigured() ? `enc:${encrypt(payload)}` : `raw:${payload}`;
        await setToken(WEBHOOK_PROVIDER, stored);
      }
    } catch {
      // Ignore invalid optional webhook URL
    }
  }

  return token;
}

async function resolveWebhookTarget(): Promise<{ url: string; token: string } | null> {
  const envUrl = process.env.BILLING_WEBHOOK_URL?.trim();
  const envToken = process.env.INQUIRY_SYNC_TOKEN?.trim();
  if (envUrl && envToken && envToken.length >= 20) {
    return { url: envUrl, token: envToken };
  }
  try {
    const raw = await getToken(WEBHOOK_PROVIDER);
    if (!raw) return null;
    const json = raw.startsWith("enc:")
      ? oauthEncryptionConfigured()
        ? decrypt(raw.slice(4))
        : null
      : raw.startsWith("raw:")
        ? raw.slice(4)
        : null;
    if (!json) return null;
    const parsed = JSON.parse(json) as { url?: string; token?: string };
    if (parsed.url && parsed.token && parsed.token.length >= 20) {
      return { url: parsed.url, token: parsed.token };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Instant push notification to the paired billing webhook endpoint
 * (e.g. https://namma-physio-billing.vercel.app/api/inquiries/webhook).
 * Never blocks or fails inquiry storage/approval if the billing endpoint is offline.
 */
export async function notifyBillingWebhook(inquiry: SyncedInquiry): Promise<void> {
  const target = await resolveWebhookTarget();
  if (!target) return;
  try {
    await fetch(target.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${target.token}`,
      },
      body: JSON.stringify({ inquiry }),
      signal: AbortSignal.timeout(4000),
    });
  } catch {
    // Expected whenever the billing software is offline; cursor/timestamp sync catches up automatically.
  }
}
