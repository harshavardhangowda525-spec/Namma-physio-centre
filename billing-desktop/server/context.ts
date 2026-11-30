import crypto from "node:crypto";
import type { DB } from "./db";

/** Optional OS-backed secret protection (Electron safeStorage / Windows DPAPI). */
export type SecretStore = {
  available: boolean;
  encrypt(plain: string): string;
  decrypt(blob: string): string;
};

export type Ctx = {
  db: DB;
  dataDir: string | null;
  secretStore: SecretStore;
};

/** Fallback used outside Electron (development). Not OS-protected. */
export const plainSecretStore: SecretStore = {
  available: false,
  encrypt: (s) => "plain:" + Buffer.from(s, "utf8").toString("base64"),
  decrypt: (b) => Buffer.from(b.replace(/^plain:/, ""), "base64").toString("utf8"),
};

/**
 * Online secret store: AES-256-GCM with a key from NPB_SECRET_KEY (64 hex chars).
 * Used for signature images and the website sync token when running on a server.
 */
export function aesSecretStore(hexKey: string): SecretStore {
  if (!/^[0-9a-f]{64}$/i.test(hexKey)) throw new Error("NPB_SECRET_KEY must be 64 hex characters");
  const key = Buffer.from(hexKey, "hex");
  return {
    available: true,
    encrypt(plain) {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv("aes-256-gcm", key, iv);
      const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
      return "aes:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
    },
    decrypt(blob) {
      if (blob.startsWith("plain:")) return plainSecretStore.decrypt(blob);
      const raw = Buffer.from(blob.replace(/^aes:/, ""), "base64");
      const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
      d.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8");
    },
  };
}
