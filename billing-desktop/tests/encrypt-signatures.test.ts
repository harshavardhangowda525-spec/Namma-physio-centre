import { describe, expect, it } from "vitest";
import { createContext, encryptPlainSignatures } from "../server/app";
import { aesSecretStore, plainSecretStore } from "../server/context";

describe("encryptPlainSignatures", () => {
  it("re-saves plain: signature rows AES-encrypted and leaves the image unchanged", async () => {
    const store = aesSecretStore("ab".repeat(32));
    const ctx = await createContext(null, store);
    await ctx.db
      .prepare("INSERT INTO users (username, display_name, password_hash, role) VALUES (?, ?, ?, 'admin')")
      .run("doc", "Doctor", "x");
    const image = "data:image/png;base64,AAAA";
    await ctx.db
      .prepare("INSERT INTO saved_signatures (user_id, signer_name, signer_qualification, image_cipher) VALUES (1, 'Doctor', '', ?)")
      .run(plainSecretStore.encrypt(image));

    expect(await encryptPlainSignatures(ctx)).toBe(1);
    const row = (await ctx.db.prepare("SELECT image_cipher FROM saved_signatures").get()) as { image_cipher: string };
    expect(row.image_cipher.startsWith("aes:")).toBe(true);
    expect(store.decrypt(row.image_cipher)).toBe(image);
    expect(await encryptPlainSignatures(ctx)).toBe(0);
  });
});
