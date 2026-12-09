import {
  AlertTriangle,
  Building2,
  CalendarCheck2,
  CalendarClock,
  Check,
  CheckCircle2,
  Globe,
  Home,
  Inbox,
  KeyRound,
  Link2,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Unplug,
  UserPlus,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import type { AppointmentInquiry, InquirySyncStatus, WebsiteInquiryStatus } from "../../shared/types";
import { get, post } from "../api";
import { useAuth } from "../auth";
import { PatientForm, type PatientPrefill } from "./patients";
import { Button, Empty, ErrorNote, Field, Modal, PageTitle, fmtDate, useToast } from "../ui";

type ExistingPatientCandidate = {
  id: number;
  patientCode: string;
  name: string;
  phone: string | null;
};

export type InquiriesResponse = {
  items: AppointmentInquiry[];
  total: number;
  sync: InquirySyncStatus;
};

type DecideResponse = {
  ok: true;
  emailSent: boolean;
  emailNote: string | null;
  inquiry: AppointmentInquiry | null;
};

export function inferSlotTime(raw: string | null | undefined): string {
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

function fmtSubmittedAt(iso: string): string {
  const d = new Date(iso);
  if (isNaN(+d)) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });
}

export function fmtInquiryMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, "");
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  return mobile;
}

export function isInquiryPending(status: WebsiteInquiryStatus | undefined): boolean {
  const s = status ?? "pending_approval";
  return s === "pending_approval" || s === "requested" || s === "reschedule_proposed" || s === "rescheduled";
}

function InquiryStatusPill({ item }: { item: AppointmentInquiry }) {
  const s = item.websiteStatus ?? "pending_approval";
  if (s === "confirmed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-semibold text-emerald-900 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
        Confirmed{item.confirmedDate ? ` · ${fmtDate(item.confirmedDate)}` : ""}
        {item.confirmedTime ? ` ${item.confirmedTime}` : ""}
      </span>
    );
  }
  if (s === "completed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-teal-100 px-2.5 py-1 text-xs font-semibold text-teal-900">
        <Check className="h-3.5 w-3.5" /> Completed
      </span>
    );
  }
  if (s === "reschedule_proposed" || s === "rescheduled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
        <CalendarClock className="h-3.5 w-3.5" /> Reschedule Proposed
      </span>
    );
  }
  if (s === "declined" || s === "rejected" || s === "cancelled") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-1 text-xs font-semibold text-rose-900">
        <XCircle className="h-3.5 w-3.5" /> {s === "cancelled" ? "Cancelled" : "Declined"}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-900 ring-1 ring-sky-200">
      <CalendarClock className="h-3.5 w-3.5 text-sky-700" /> Pending Doctor Approval
    </span>
  );
}

export function ApproveWebsiteInquiryModal({
  inquiry,
  initialMode = "confirm",
  onClose,
  onCompleted,
}: {
  inquiry: AppointmentInquiry | null;
  initialMode?: "confirm" | "decline";
  onClose: () => void;
  onCompleted: () => void;
}) {
  const toast = useToast();
  const [mode, setMode] = useState<"confirm" | "decline">(initialMode);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("10:00");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!inquiry) return;
    setMode(initialMode);
    setDate(inquiry.confirmedDate || inquiry.preferredDate);
    setTime(inferSlotTime(inquiry.confirmedTime || inquiry.preferredTime));
    setMessage("");
    setErr(null);
  }, [inquiry, initialMode]);

  if (!inquiry) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!inquiry) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await post<DecideResponse>(`/inquiries/${encodeURIComponent(inquiry.reference)}/decide`, {
        decision: mode,
        ...(mode === "confirm" ? { date, time } : {}),
        message: message.trim() || null,
      });
      if (mode === "confirm") {
        if (res.emailSent) {
          toast("Appointment confirmed! Patient confirmation email sent & added to Appointments.");
        } else if (!inquiry.email) {
          toast("Appointment confirmed & added to Appointments (patient did not enter an email address).");
        } else {
          toast(
            `Appointment confirmed & added to Appointments (${res.emailNote || "authorize clinic Gmail at nammaphysiocentre.in/admin to send emails"}).`,
          );
        }
      } else {
        toast(res.emailSent ? "Appointment request declined & patient notified by email." : "Appointment request declined.");
      }
      onCompleted();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={!!inquiry}
      onClose={onClose}
      title={
        mode === "confirm"
          ? `Approve & confirm website appointment (${inquiry.reference})`
          : `Decline website appointment (${inquiry.reference})`
      }
    >
      <form onSubmit={submit} className="space-y-4 text-sm">
        <div className="rounded-xl border border-line bg-cream/70 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-navy-900">{inquiry.patientName}</p>
            <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold capitalize text-teal-800 ring-1 ring-line">
              {inquiry.visitType} visit
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            {fmtInquiryMobile(inquiry.mobile)}
            {inquiry.email ? ` · ${inquiry.email}` : " · No email provided"}
          </p>
          <p className="mt-1.5 text-xs text-navy-800">
            Patient requested: <strong>{fmtDate(inquiry.preferredDate)}</strong> ({inquiry.preferredTime})
            {inquiry.reason ? ` · ${inquiry.reason}` : ""}
          </p>
        </div>

        {mode === "confirm" ? (
          <>
            <div className="rounded-xl border border-teal-200 bg-teal-50/75 p-3 text-xs text-teal-950">
              Confirming will mark this booking <strong>Confirmed</strong> on{" "}
              <strong>nammaphysiocentre.in</strong>, add it directly to your clinic{" "}
              <strong>Appointments</strong> schedule, and send{" "}
              {inquiry.email ? (
                <>
                  a confirmation email to <strong>{inquiry.email}</strong> letting them know they can visit the clinic.
                </>
              ) : (
                "an update to the website record (no patient email address was provided on this submission)."
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Confirmed appointment date">
                <input
                  className="input"
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  required
                />
              </Field>
              <Field label="Confirmed appointment time">
                <input
                  className="input"
                  type="time"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  required
                />
              </Field>
            </div>
            <Field label="Optional note for patient email" hint="Included in the confirmation email if entered">
              <textarea
                className="input"
                rows={2}
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                placeholder="e.g., Please bring any prior X-ray/MRI reports if available."
              />
            </Field>
          </>
        ) : (
          <Field label="Optional polite note for patient" hint="Sent to the patient if an email address is on file">
            <textarea
              className="input"
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="e.g., This slot is unavailable; please call or WhatsApp the clinic for an alternate time."
            />
          </Field>
        )}

        <ErrorNote error={err} />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-2">
            {mode === "confirm" ? (
              <Button type="submit" loading={busy}>
                <Send className="h-4 w-4" /> Confirm &amp; send email
              </Button>
            ) : (
              <Button type="submit" variant="danger" loading={busy}>
                <XCircle className="h-4 w-4" /> Decline request
              </Button>
            )}
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
          <button
            type="button"
            onClick={() => setMode(mode === "confirm" ? "decline" : "confirm")}
            className="text-xs font-semibold text-muted underline hover:text-navy-900"
          >
            {mode === "confirm" ? "Decline instead" : "Switch to Approve & Confirm"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function AppointmentInquiriesPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const admin = can("settings.write");
  const canEnroll = can("patients.write");
  const canApprove = can("appointments.write");

  const [q, setQ] = useState("");
  const [visitType, setVisitType] = useState<"" | "clinic" | "home">("");
  const [statusFilter, setStatusFilter] = useState<"" | "pending" | "confirmed" | "declined">("");
  const [data, setData] = useState<InquiriesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [connectOpen, setConnectOpen] = useState(false);
  const [checkingRef, setCheckingRef] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<{ inquiry: AppointmentInquiry; mode: "confirm" | "decline" } | null>(null);
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    inquiry: AppointmentInquiry;
    prefill: PatientPrefill;
    matches: ExistingPatientCandidate[];
  } | null>(null);
  const [enrollPrefill, setEnrollPrefill] = useState<{ inquiry: AppointmentInquiry; prefill: PatientPrefill } | null>(null);
  const [browserOnline, setBrowserOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));

  async function startEnrollFromInquiry(item: AppointmentInquiry) {
    if (!canEnroll) return;
    setCheckingRef(item.reference);
    const fullAddress = [item.address, item.locality, item.pinCode ? `PIN ${item.pinCode}` : null]
      .filter(Boolean)
      .join(", ");
    const adminNoteParts = [
      `Enrolled from website inquiry ${item.reference}`,
      item.visitType === "home" ? "Preferred: Home visit" : "Preferred: Clinic visit",
      item.preferredDate ? `Slot: ${item.preferredDate} ${item.preferredTime}` : null,
    ].filter(Boolean);
    const prefill: PatientPrefill = {
      name: item.patientName,
      phone: fmtInquiryMobile(item.mobile),
      email: item.email ?? "",
      address: fullAddress,
      adminNotes: adminNoteParts.join(" · "),
    };

    try {
      const digits = item.mobile.replace(/\D/g, "").slice(-10);
      const queries = [digits.length >= 6 ? digits : "", item.patientName.trim()].filter(Boolean);
      const seen = new Map<number, ExistingPatientCandidate>();
      for (const queryTerm of queries) {
        const res = await get<{ items: ExistingPatientCandidate[] }>(
          `/patients?q=${encodeURIComponent(queryTerm)}&limit=10`,
        );
        for (const p of res.items) {
          const pDigits = (p.phone ?? "").replace(/\D/g, "").slice(-10);
          const samePhone = digits.length >= 8 && pDigits === digits;
          const sameName = p.name.trim().toLowerCase() === item.patientName.trim().toLowerCase();
          if (samePhone || sameName) seen.set(p.id, p);
        }
      }
      const matches = [...seen.values()];
      if (matches.length > 0) {
        setDuplicatePrompt({ inquiry: item, prefill, matches });
      } else {
        setEnrollPrefill({ inquiry: item, prefill });
      }
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setCheckingRef(null);
    }
  }

  const knownTotal = useRef<number | null>(null);
  const configuredRef = useRef(false);

  const loadList = useCallback(
    async (silent = false, suppressNewToast = false) => {
      if (!silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (q.trim()) params.set("q", q.trim());
        if (visitType) params.set("visitType", visitType);
        if (statusFilter) params.set("status", statusFilter);
        params.set("limit", "200");
        const res = await get<InquiriesResponse>(`/inquiries?${params.toString()}`);
        setData(res);
        configuredRef.current = res.sync.configured;
        setError(null);
        if (!q.trim() && !visitType && !statusFilter) {
          if (silent && !suppressNewToast && knownTotal.current !== null && res.total > knownTotal.current) {
            const diff = res.total - knownTotal.current;
            toast(`${diff} new website ${diff === 1 ? "inquiry" : "inquiries"} synchronized`);
          }
          knownTotal.current = res.total;
        }
      } catch (e) {
        if (!silent) setError((e as Error).message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [q, visitType, statusFilter, toast],
  );

  const runSync = useCallback(
    async (manual = false) => {
      setSyncing(true);
      try {
        const r = await post<{ added: number; status: InquirySyncStatus }>("/inquiries/sync");
        await loadList(true, manual);
        if (manual) {
          if (r.status.state === "offline") {
            toast("Offline — pending inquiries will sync automatically once reconnected", "error");
          } else if (r.added > 0) {
            toast(`Synchronized ${r.added} ${r.added === 1 ? "inquiry" : "inquiries"}`);
          } else {
            toast("Up to date with nammaphysiocentre.in");
          }
        }
      } catch (e) {
        if (manual) toast((e as Error).message, "error");
      } finally {
        setSyncing(false);
      }
    },
    [loadList, toast],
  );

  useEffect(() => {
    void loadList(false);
  }, [loadList]);

  // Trigger an immediate background sync on first mount when configured
  const didInitialSync = useRef(false);
  useEffect(() => {
    if (didInitialSync.current || !data?.sync.configured) return;
    didInitialSync.current = true;
    void runSync(false);
  }, [data?.sync.configured, runSync]);

  // Live auto-refresh and instant synchronization upon internet reconnection
  useEffect(() => {
    const onOnline = () => {
      setBrowserOnline(true);
      void runSync(false);
    };
    const onOffline = () => setBrowserOnline(false);
    let lastFocusSync = 0;
    const onFocus = () => {
      if (document.visibilityState === "visible" && Date.now() - lastFocusSync > 30_000) {
        lastFocusSync = Date.now();
        void runSync(false);
      }
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", onFocus);

    // Every 30 s pull new/updated inquiries from the website (or reload local list).
    // The online (Vercel) app has no background timer, so this keeps an open Inquiries page live on phones too.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (configuredRef.current) void runSync(false);
      else void loadList(true);
    }, 30_000);

    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", onFocus);
      window.clearInterval(timer);
    };
  }, [loadList, runSync]);

  const sync = data?.sync;
  const isOffline = !browserOnline || sync?.state === "offline";

  return (
    <div>
      <PageTitle
        title="Appointment Inquiries"
        subtitle="Live appointment requests from nammaphysiocentre.in — approve here to confirm on the schedule and email the patient."
        actions={
          <div className="flex flex-wrap gap-2">
            {sync?.configured && (
              <Button variant="secondary" data-guide-id="inquiries-sync-btn" onClick={() => runSync(true)} loading={syncing}>
                <RefreshCw className="h-4 w-4" /> Sync now
              </Button>
            )}
            {admin && (
              <Button variant={sync?.configured ? "secondary" : "primary"} data-guide-id="inquiries-connect-btn" onClick={() => setConnectOpen(true)}>
                <Link2 className="h-4 w-4" /> {sync?.configured ? "Sync settings" : "Connect website"}
              </Button>
            )}
          </div>
        }
      />

      {/* Synchronization status banner */}
      {sync && (
        <div
          data-guide-id="inquiries-sync-banner"
          className={`mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm ${
            !sync.configured
              ? "border-amber-200 bg-amber-50/80 text-amber-950"
              : isOffline
                ? "border-amber-200 bg-amber-50/80 text-amber-950"
                : sync.state === "auth_error" || sync.state === "error"
                  ? "border-rose-200 bg-rose-50 text-rose-900"
                  : "border-teal-200 bg-teal-50/70 text-teal-950"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {!sync.configured ? (
              <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            ) : isOffline ? (
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            ) : (
              <Globe className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" />
            )}
            <div>
              {!sync.configured ? (
                <p>
                  <span className="font-semibold">Website sync not connected yet.</span>{" "}
                  {admin
                    ? "Click Connect website and enter your nammaphysiocentre.in admin password once so website bookings reflect here and in Appointments automatically."
                    : "Ask a clinic administrator to connect website synchronization."}
                </p>
              ) : isOffline ? (
                <p>
                  <span className="font-semibold">Currently offline.</span> New inquiries stay safely stored on nammaphysiocentre.in and will synchronize automatically when internet reconnects.
                </p>
              ) : sync.state === "auth_error" || sync.state === "error" ? (
                <p>
                  <span className="font-semibold">Sync issue:</span> {sync.lastError ?? "Could not reach the website."}
                </p>
              ) : (
                <p>
                  <span className="font-semibold">Connected to live website</span> ·{" "}
                  <span className="font-medium">{sync.websiteUrl}</span>
                  {sync.lastSyncAt && <span className="text-teal-800/85"> · Last synced {fmtSubmittedAt(sync.lastSyncAt)}</span>}
                </p>
              )}
            </div>
          </div>
          {sync.configured && (
            <span className="rounded-full bg-white/80 px-3 py-1 text-xs font-semibold text-navy-900 ring-1 ring-line">
              {sync.totalInquiries} {sync.totalInquiries === 1 ? "inquiry" : "inquiries"} synced
            </span>
          )}
        </div>
      )}

      {/* Search & visit type / status filter */}
      <div className="card mb-4 flex flex-wrap items-center gap-3 p-3" data-guide-id="inquiries-search-filter">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            className="input pl-10"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by patient name, mobile, reference, locality or reason…"
            aria-label="Search appointment inquiries"
          />
        </div>
        <select
          className="input !w-44"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "" | "pending" | "confirmed" | "declined")}
          aria-label="Filter by approval status"
        >
          <option value="">All statuses</option>
          <option value="pending">Pending approval</option>
          <option value="confirmed">Confirmed</option>
          <option value="declined">Declined</option>
        </select>
        <select
          className="input !w-44"
          value={visitType}
          onChange={(e) => setVisitType(e.target.value as "" | "clinic" | "home")}
          aria-label="Filter by visit type"
        >
          <option value="">All visit types</option>
          <option value="clinic">Clinic visit</option>
          <option value="home">Home visit</option>
        </select>
      </div>

      <ErrorNote error={error} />

      {loading && !data ? (
        <p className="text-muted">Loading…</p>
      ) : data && data.items.length === 0 ? (
        <div className="card">
          <Empty icon={<Inbox className="h-5 w-5" />} title={q || visitType || statusFilter ? "No matching inquiries" : "No appointment inquiries yet"}>
            {q || visitType || statusFilter
              ? "Try clearing the search or filter."
              : "When patients submit an appointment request on nammaphysiocentre.in, their details appear here automatically."}
          </Empty>
        </div>
      ) : (
        <div className="space-y-4">
          {data?.items.map((item, idx) => {
            const pending = isInquiryPending(item.websiteStatus);
            const confirmed = item.websiteStatus === "confirmed" || item.websiteStatus === "completed";
            return (
              <article key={item.reference} className="card p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <InquiryStatusPill item={item} />
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
                          item.visitType === "home"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-teal-100 text-teal-800"
                        }`}
                      >
                        {item.visitType === "home" ? (
                          <>
                            <Home className="h-3.5 w-3.5" /> Home visit
                          </>
                        ) : (
                          <>
                            <Building2 className="h-3.5 w-3.5" /> Clinic visit
                          </>
                        )}
                      </span>
                      <code className="rounded-lg bg-cream px-2 py-0.5 text-xs font-semibold text-navy-800">
                        {item.reference}
                      </code>
                      <span className="text-xs text-muted">
                        Submitted <b className="font-medium text-navy-900">{fmtSubmittedAt(item.submittedAt)}</b>
                      </span>
                    </div>

                    <h2 className="mt-3 font-display text-xl font-medium text-navy-900">{item.patientName}</h2>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-navy-800">
                      <a
                        href={`tel:${item.mobile.replace(/\s+/g, "")}`}
                        className="inline-flex items-center gap-1.5 font-medium text-teal-800 hover:underline"
                      >
                        <Phone className="h-3.5 w-3.5 text-teal-600" />
                        <span className="num">{fmtInquiryMobile(item.mobile)}</span>
                      </a>
                      {item.email && (
                        <span className="inline-flex items-center gap-1.5 text-muted">
                          <Mail className="h-3.5 w-3.5" />
                          {item.email}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-line bg-cream/70 px-4 py-2.5 text-sm sm:text-right">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-wide text-muted uppercase">
                      <CalendarClock className="h-3.5 w-3.5 text-teal-600" />
                      {confirmed && item.confirmedDate ? "Confirmed slot" : "Preferred slot"}
                    </p>
                    <p className="mt-0.5 font-semibold text-navy-900">
                      {fmtDate(confirmed && item.confirmedDate ? item.confirmedDate : item.preferredDate)}
                    </p>
                    <p className="text-xs text-muted">
                      {confirmed && item.confirmedTime ? item.confirmedTime : item.preferredTime}
                    </p>
                  </div>
                </div>

                {item.visitType === "home" && (item.address || item.locality || item.pinCode) && (
                  <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-line bg-ivory px-3.5 py-2.5 text-sm text-navy-900">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-teal-600" />
                    <div>
                      <p className="text-xs font-semibold tracking-wide text-muted uppercase">Home visit address</p>
                      <p className="mt-0.5 whitespace-pre-wrap">
                        {[item.address, item.locality, item.pinCode ? `PIN ${item.pinCode}` : null]
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    </div>
                  </div>
                )}

                {(item.reason || item.notes) && (
                  <div className="mt-3 grid gap-3 rounded-xl bg-cream p-3.5 text-sm sm:grid-cols-2">
                    {item.reason && (
                      <div className={item.notes ? "" : "sm:col-span-2"}>
                        <p className="text-xs font-semibold tracking-wide text-muted uppercase">Requested service / reason</p>
                        <p className="mt-0.5 text-navy-900">{item.reason}</p>
                      </div>
                    )}
                    {item.notes && (
                      <div className={item.reason ? "" : "sm:col-span-2"}>
                        <p className="text-xs font-semibold tracking-wide text-muted uppercase">Additional notes</p>
                        <p className="mt-0.5 whitespace-pre-wrap text-navy-900">{item.notes}</p>
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 pt-1">
                  <p className="flex items-center gap-1.5 text-xs text-muted">
                    <ShieldCheck className="h-3.5 w-3.5 text-teal-600" />
                    Patient consent recorded on website {fmtSubmittedAt(item.consentAt)}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {canApprove && pending && sync?.configured && (
                      <>
                        <Button
                          size="sm"
                          data-guide-id={idx === 0 ? "inquiries-approve-btn" : undefined}
                          onClick={() => setDeciding({ inquiry: item, mode: "confirm" })}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; confirm
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="!text-rose-700"
                          onClick={() => setDeciding({ inquiry: item, mode: "decline" })}
                        >
                          Decline
                        </Button>
                      </>
                    )}
                    {confirmed && (
                      <Button size="sm" variant="secondary" onClick={() => nav("/appointments")}>
                        <CalendarCheck2 className="h-3.5 w-3.5" /> View in Appointments
                      </Button>
                    )}
                    {item.linkedPatientId ? (
                      <Button size="sm" variant="secondary" onClick={() => nav(`/patients/${item.linkedPatientId}`)}>
                        Open patient
                      </Button>
                    ) : (
                      canEnroll && (
                        <Button
                          size="sm"
                          variant="secondary"
                          data-guide-id={idx === 0 ? "inquiries-enroll-btn" : undefined}
                          loading={checkingRef === item.reference}
                          onClick={() => void startEnrollFromInquiry(item)}
                        >
                          <UserPlus className="h-3.5 w-3.5" /> Enroll as patient
                        </Button>
                      )
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ApproveWebsiteInquiryModal
        inquiry={deciding?.inquiry ?? null}
        initialMode={deciding?.mode ?? "confirm"}
        onClose={() => setDeciding(null)}
        onCompleted={() => {
          setDeciding(null);
          void loadList(true, true);
        }}
      />

      {duplicatePrompt && (
        <Modal
          open={!!duplicatePrompt}
          onClose={() => setDuplicatePrompt(null)}
          title="Potential existing patient found"
        >
          <div className="space-y-4 text-sm">
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-950">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p>
                We found {duplicatePrompt.matches.length === 1 ? "an existing patient record" : `${duplicatePrompt.matches.length} existing patient records`} matching{" "}
                <strong>{duplicatePrompt.inquiry.patientName}</strong> or mobile{" "}
                <strong>{fmtInquiryMobile(duplicatePrompt.inquiry.mobile)}</strong>. Select an existing record to avoid duplicates, or continue only if this is a different person.
              </p>
            </div>
            <div className="divide-y divide-line rounded-xl border border-line">
              {duplicatePrompt.matches.map((m) => (
                <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                  <div>
                    <p className="font-semibold text-navy-900">{m.name}</p>
                    <p className="text-xs text-muted">
                      {m.patientCode}
                      {m.phone ? ` · ${m.phone}` : ""}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    onClick={() => {
                      setDuplicatePrompt(null);
                      nav(`/patients/${m.id}`);
                    }}
                  >
                    Open patient
                  </Button>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap justify-between gap-2 pt-1">
              <Button
                variant="secondary"
                onClick={() => {
                  const next = { inquiry: duplicatePrompt.inquiry, prefill: duplicatePrompt.prefill };
                  setDuplicatePrompt(null);
                  setEnrollPrefill(next);
                }}
              >
                Different person — continue registration
              </Button>
              <Button variant="ghost" onClick={() => setDuplicatePrompt(null)}>
                Cancel
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {enrollPrefill && (
        <Modal
          open={!!enrollPrefill}
          onClose={() => setEnrollPrefill(null)}
          title={`Enroll patient from inquiry (${enrollPrefill.inquiry.reference})`}
          wide
        >
          <div className="mb-4 rounded-xl border border-teal-200 bg-teal-50/70 p-3 text-xs text-teal-950">
            Details below are prefilled from website inquiry <strong>{enrollPrefill.inquiry.reference}</strong>. Verify accuracy with the patient, confirm clinic storage consent, and click <strong>Create patient</strong>.
          </div>
          <PatientForm
            prefill={enrollPrefill.prefill}
            onCancel={() => setEnrollPrefill(null)}
            onSaved={(id) => {
              setEnrollPrefill(null);
              toast("Patient enrolled");
              nav(`/patients/${id}`);
            }}
          />
        </Modal>
      )}

      {admin && sync && (
        <Modal open={connectOpen} onClose={() => setConnectOpen(false)} title="Website appointment synchronization">
          <ConnectWebsiteForm
            current={sync}
            onDone={() => {
              setConnectOpen(false);
              void loadList(false);
            }}
          />
        </Modal>
      )}
    </div>
  );
}

function ConnectWebsiteForm({ current, onDone }: { current: InquirySyncStatus; onDone: () => void }) {
  const toast = useToast();
  const [websiteUrl, setWebsiteUrl] = useState(
    current.websiteUrl && !current.websiteUrl.includes("namma-physio-centre-psi.vercel.app")
      ? current.websiteUrl
      : "https://nammaphysiocentre.in",
  );
  const [mode, setMode] = useState<"password" | "token">("password");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const body =
        mode === "password"
          ? { websiteUrl, password }
          : { websiteUrl, token };
      const r = await post<{ added: number; status: InquirySyncStatus }>("/inquiries/connect", body);
      toast(
        r.added > 0
          ? `Connected to nammaphysiocentre.in and synced ${r.added} ${r.added === 1 ? "appointment request" : "appointment requests"}`
          : "Connected to nammaphysiocentre.in",
      );
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    setBusy(true);
    setErr(null);
    try {
      await post("/inquiries/disconnect");
      toast("Website synchronization disconnected");
      onDone();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 text-sm">
      <p className="rounded-xl bg-teal-50/80 p-3 text-xs text-teal-900">
        Connects your billing software directly to your live clinic website (<strong>nammaphysiocentre.in</strong>) over HTTPS so website appointment requests appear here automatically and 1-click approvals send patient confirmation emails. Your password is used once and never stored.
      </p>

      <Field label="Clinic website URL" hint="Use https://nammaphysiocentre.in">
        <input
          className="input"
          value={websiteUrl}
          onChange={(e) => setWebsiteUrl(e.target.value)}
          required
          placeholder="https://nammaphysiocentre.in"
        />
      </Field>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setMode("password")}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            mode === "password" ? "bg-navy-900 text-white" : "bg-cream text-navy-800"
          }`}
        >
          Pair with admin password
        </button>
        <button
          type="button"
          onClick={() => setMode("token")}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
            mode === "token" ? "bg-navy-900 text-white" : "bg-cream text-navy-800"
          }`}
        >
          Use sync token
        </button>
      </div>

      {mode === "password" ? (
        <Field label="Website admin password" hint="Used once to issue an encrypted sync key; your password is never stored.">
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </Field>
      ) : (
        <Field label="Sync token" hint="20+ character Bearer token matching INQUIRY_SYNC_TOKEN or a paired token">
          <input
            className="input font-mono text-xs"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            required
          />
        </Field>
      )}

      <ErrorNote error={err} />

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex gap-2">
          <Button type="submit" loading={busy}>
            <Link2 className="h-4 w-4" /> {current.configured ? "Reconnect & sync" : "Connect & sync"}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
        {current.configured && (
          <Button type="button" variant="ghost" className="!text-rose-700" onClick={disconnect} loading={busy}>
            <Unplug className="h-4 w-4" /> Disconnect
          </Button>
        )}
      </div>
    </form>
  );
}
