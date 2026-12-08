import type { jsPDF } from "jspdf";

/**
 * Turns a generated bill (jsPDF document) into sharp PNG pictures, one per page, so it can be
 * sent on WhatsApp as an image that opens instantly on any phone. Runs entirely on this device.
 */
export async function pdfToPngFiles(doc: jsPDF, baseName: string): Promise<File[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const workerUrl = (await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(doc.output("arraybuffer")), useSystemFonts: true }).promise;
  const files: File[] = [];
  const name = baseName.replace(/\.pdf$/i, "");
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2.2 }); // A4 ≈ 1310 px wide: sharp after WhatsApp compression
    const c = document.createElement("canvas");
    c.width = Math.round(viewport.width);
    c.height = Math.round(viewport.height);
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: g, viewport }).promise;
    const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not create image"))), "image/png"));
    files.push(new File([blob], pdf.numPages > 1 ? `${name} (page ${i}).png` : `${name}.png`, { type: "image/png" }));
  }
  await pdf.destroy();
  return files;
}

export function downloadFiles(files: File[]) {
  files.forEach((f, i) =>
    setTimeout(() => {
      const url = URL.createObjectURL(f);
      const a = document.createElement("a");
      a.href = url;
      a.download = f.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, i * 300),
  );
}

/**
 * Opens the phone's share menu (WhatsApp, etc.) with the bill picture(s). Where a browser can't
 * share files (most computers), saves the picture(s) and opens the patient's WhatsApp chat instead.
 */
export async function shareImagesToWhatsApp(opts: { files: File[]; title: string; phone?: string | null }): Promise<"shared" | "cancelled" | "downloaded"> {
  const nav = navigator as Navigator & { canShare?: (d?: ShareData) => boolean };
  if (typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare({ files: opts.files })) {
    try {
      await nav.share({ files: opts.files, title: opts.title });
      return "shared";
    } catch (e) {
      if ((e as Error).name === "AbortError") return "cancelled";
    }
  }
  downloadFiles(opts.files);
  const digits = (opts.phone ?? "").replace(/\D/g, "");
  const wa = digits.length === 10 ? `91${digits}` : digits;
  window.open(wa ? `https://wa.me/${wa}` : "https://web.whatsapp.com/", "_blank", "noopener");
  return "downloaded";
}
