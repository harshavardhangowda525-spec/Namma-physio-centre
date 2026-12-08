import type { Settings } from "../server/settings";
import type { DocumentSignatureRecord, SavedSignatureInfo, SignableDocumentType } from "../shared/types";
import { get, post } from "./api";

/**
 * "Sign & stamp" automatic mode: when the doctor prints or shares a bill that isn't signed yet,
 * his saved signature is applied (recorded and locked like a manual signature). Does nothing for
 * staff without signing rights, when no signature is saved, or when the clinic switched it off.
 */
export async function autoSignIfEnabled(opts: {
  docType: SignableDocumentType;
  docId: number | null | undefined;
  settings: Settings;
  canSign: boolean;
  existing: DocumentSignatureRecord | null | undefined;
}): Promise<DocumentSignatureRecord | null> {
  if (opts.existing) return opts.existing;
  if (!opts.docId || !opts.canSign || opts.settings.invoice.autoSign === false) return null;
  const saved = await get<SavedSignatureInfo>("/signatures/me").catch(() => null);
  if (!saved?.hasSaved) return null;
  try {
    const r = await post<{ signature: DocumentSignatureRecord }>(`/documents/${opts.docType}/${opts.docId}/sign`, {
      mode: "saved",
      confirmAuthorization: true,
    });
    return r.signature;
  } catch {
    // Already signed in another tab, or the bill can't be signed (void/cancelled): use what exists
    const r = await get<{ signature: DocumentSignatureRecord | null }>(`/documents/${opts.docType}/${opts.docId}/signature`).catch(() => null);
    return r?.signature ?? null;
  }
}
