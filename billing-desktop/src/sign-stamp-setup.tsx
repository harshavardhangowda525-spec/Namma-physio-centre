import { Camera, CheckCircle2, RotateCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Settings } from "../server/settings";
import type { SavedSignatureInfo } from "../shared/types";
import { del, get, put } from "./api";
import { useAuth } from "./auth";
import { cleanInkPhoto, turnClockwise } from "./ink-cleanup";
import { Button, ErrorNote, Field, useLoad, useToast } from "./ui";

/** Settings → Sign & stamp: two phone photos, once. The bills then carry them automatically. */
export function SignStampSetup() {
  const { can } = useAuth();
  const toast = useToast();
  const canSign = can("signatures.manage");
  const admin = can("settings.write");
  const { data: settings, reload: reloadSettings } = useLoad(() => get<Settings>("/settings"), []);
  const { data: saved, reload: reloadSaved } = useLoad(
    () => (canSign ? get<SavedSignatureInfo>("/signatures/me") : Promise.resolve(null)),
    [canSign],
  );

  const [sig, setSig] = useState<string | null>(null);
  const [stamp, setStamp] = useState<string | null>(null);
  const [signerName, setSignerName] = useState("");
  const [qual, setQual] = useState("");
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState<"sig" | "stamp" | "save" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [checkTurn, setCheckTurn] = useState<"sig" | "stamp" | null>(null);

  useEffect(() => {
    if (saved) {
      setSig(saved.imageDataUrl);
      setSignerName(saved.signerName || "");
      setQual(saved.signerQualification || "");
    }
  }, [saved]);
  useEffect(() => {
    if (settings) {
      setStamp(settings.clinic.stampDataUrl ?? null);
      setAuto(settings.invoice.autoSign !== false);
      setSignerName((n) => n || settings.clinic.signerName || "Dr. Sunil Kumar PT");
      setQual((q) => q || settings.clinic.signerQualification || "");
    }
  }, [settings]);

  if (!canSign && !admin) return <p className="text-sm text-muted">Only the doctor's or an administrator's login can set up the signature and stamp.</p>;
  if (!settings) return <p className="text-muted">Loading…</p>;

  async function onPhoto(kind: "sig" | "stamp", file: File | undefined) {
    if (!file) return;
    setErr(null);
    setBusy(kind);
    try {
      const r = await cleanInkPhoto(file);
      if (kind === "sig") setSig(r.dataUrl);
      else setStamp(r.dataUrl);
      setCheckTurn(kind);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function turn(kind: "sig" | "stamp") {
    const cur = kind === "sig" ? sig : stamp;
    if (!cur) return;
    const next = await turnClockwise(cur);
    if (kind === "sig") setSig(next);
    else setStamp(next);
  }

  async function saveAll() {
    setErr(null);
    setBusy("save");
    try {
      if (canSign && sig && sig !== saved?.imageDataUrl) {
        await put("/signatures/me", { imageDataUrl: sig, signerName: signerName.trim() || "Dr. Sunil Kumar PT", signerQualification: qual.trim() });
      } else if (canSign && sig && saved?.hasSaved && (signerName !== saved.signerName || qual !== saved.signerQualification)) {
        await put("/signatures/me", { imageDataUrl: sig, signerName: signerName.trim() || "Dr. Sunil Kumar PT", signerQualification: qual.trim() });
      }
      if (admin) {
        const fresh = await get<Settings>("/settings");
        await put("/settings", {
          ...fresh,
          clinic: { ...fresh.clinic, stampDataUrl: stamp },
          invoice: { ...fresh.invoice, autoSign: auto, showStamp: stamp ? true : fresh.invoice.showStamp, showSignature: true },
        });
      }
      reloadSaved();
      reloadSettings();
      toast("Sign & stamp saved");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function removeSignature() {
    await del("/signatures/me");
    setSig(null);
    reloadSaved();
    toast("Saved signature removed");
  }

  const ready = Boolean((canSign ? sig : true) && stamp);

  return (
    <div className="space-y-5" data-guide-id="sign-stamp-setup">
      <div className="card p-5">
        <h2 className="text-lg font-semibold">Sign &amp; stamp</h2>
        <p className="mt-1 text-sm text-muted">
          Set up once with two phone photos. After that, the doctor's signature and the clinic stamp go on every bill
          automatically when it's printed or sent on WhatsApp.
        </p>
        {ready && (
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-800 ring-1 ring-teal-200">
            <CheckCircle2 className="h-3.5 w-3.5" /> Ready
          </p>
        )}
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {canSign && (
          <div data-guide-id="sign-stamp-signature"><InkCard
            title="Doctor's signature"
            hint="Sign on plain white paper with a dark pen and take one photo. The app removes the paper by itself."
            image={sig}
            busy={busy === "sig"}
            onPhoto={(f) => void onPhoto("sig", f)}
            onTurn={() => void turn("sig")}
            askTurn={checkTurn === "sig"}
            onRemove={saved?.hasSaved ? () => void removeSignature() : undefined}
          >
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Name under signature"><input className="input" value={signerName} onChange={(e) => setSignerName(e.target.value)} /></Field>
              <Field label="Qualification (optional)"><input className="input" value={qual} placeholder="e.g. PT, MIAP" onChange={(e) => setQual(e.target.value)} /></Field>
            </div>
          </InkCard></div>
        )}
        {admin && (
          <div data-guide-id="sign-stamp-stamp"><InkCard
            title="Clinic stamp"
            hint="Stamp once on plain white paper and take one photo. It's cleaned up the same way."
            image={stamp}
            busy={busy === "stamp"}
            onPhoto={(f) => void onPhoto("stamp", f)}
            onTurn={() => void turn("stamp")}
            askTurn={checkTurn === "stamp"}
            onRemove={stamp ? () => setStamp(null) : undefined}
          /></div>
        )}
      </div>

      {admin && (
        <label className="card flex cursor-pointer items-start gap-3 p-4 text-sm" data-guide-id="sign-stamp-auto">
          <input type="checkbox" className="mt-0.5 h-5 w-5 accent-teal-600" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          <span>
            <b className="text-navy-900">Add the signature and stamp automatically</b>
            <span className="block text-muted">
              When the doctor prints a bill or sends it on WhatsApp, his saved signature is applied and the bill is locked
              against changes. Reception and other staff can't apply it.
            </span>
          </span>
        </label>
      )}

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 bg-cream/90 py-4 backdrop-blur">
        <Button loading={busy === "save"} onClick={() => void saveAll()} disabled={busy === "sig" || busy === "stamp"}>Done</Button>
        <ErrorNote error={err} />
      </div>
    </div>
  );
}

function InkCard({
  title, hint, image, busy, onPhoto, onTurn, onRemove, children, askTurn,
}: {
  title: string; hint: string; image: string | null; busy: boolean; askTurn?: boolean;
  onPhoto: (f: File | undefined) => void; onTurn: () => void; onRemove?: () => void; children?: React.ReactNode;
}) {
  return (
    <div className="card h-full p-5">
      <p className="label">{title}</p>
      <div className="grid h-36 place-items-center rounded-2xl border border-dashed border-teal-200 bg-white p-3">
        {busy ? (
          <span className="text-sm text-muted">Cleaning up the photo…</span>
        ) : image ? (
          <img src={image} alt={title} className="max-h-full max-w-full object-contain" />
        ) : (
          <span className="text-sm text-muted">No photo yet</span>
        )}
      </div>
      {askTurn && image && !busy ? (
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
          Check it reads the right way up. If it's sideways or upside down, tap Turn.
        </p>
      ) : (
        <p className="mt-2 text-xs text-muted">{hint}</p>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <label className="cursor-pointer">
          <span className="inline-flex h-11 items-center gap-2 rounded-xl bg-teal-600 px-4 text-sm font-semibold text-white shadow-sm">
            <Camera className="h-4 w-4" /> {image ? "Take photo again" : "Take photo"}
          </span>
          <input type="file" accept="image/*" className="sr-only" onChange={(e) => (onPhoto(e.target.files?.[0]), (e.target.value = ""))} />
        </label>
        {image && (
          <Button variant="secondary" onClick={onTurn} aria-label="Turn the picture">
            <RotateCw className="h-4 w-4" /> Turn
          </Button>
        )}
        {image && onRemove && (
          <Button variant="ghost" className="!text-rose-700" onClick={onRemove}>
            <Trash2 className="h-4 w-4" /> Remove
          </Button>
        )}
      </div>
      {children}
    </div>
  );
}
