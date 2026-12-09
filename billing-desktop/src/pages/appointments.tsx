import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Globe,
  Home,
  Link2,
  Phone,
  Plus,
  Stethoscope,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { APPOINTMENT_STATUSES, type AppointmentInquiry, type AppointmentStatus } from "../../shared/types";
import { ApiError, get, post, put } from "../api";
import { useAuth } from "../auth";
import { PatientPicker, type PickedPatient } from "../patient-picker";
import { Button, Empty, ErrorNote, Field, Modal, PageTitle, StatusBadge, fmtDate, todayLocal, useLoad, useToast } from "../ui";
import { ApproveWebsiteInquiryModal, fmtInquiryMobile, type InquiriesResponse } from "./inquiries";

type Appt = {
  id: number;
  patient_id: number;
  patient_name: string;
  patient_code: string;
  patient_phone: string | null;
  visit_type: "clinic" | "home";
  date: string;
  time: string;
  physiotherapist: string | null;
  status: AppointmentStatus;
  notes: string | null;
  website_reference?: string | null;
};

export function AppointmentForm({ patient, initial, onDone, onCancel }: { patient?: PickedPatient; initial?: Appt; onDone: () => void; onCancel: () => void }) {
  const { data: settings } = useLoad(() => get<{ physiotherapists: string[] }>("/settings"), []);
  const [p, setP] = useState<PickedPatient | null>(patient ?? (initial ? { id: initial.patient_id, name: initial.patient_name, patientCode: initial.patient_code } : null));
  const [f, setF] = useState({
    visitType: initial?.visit_type ?? "clinic", date: initial?.date ?? todayLocal(), time: initial?.time ?? "10:00",
    physiotherapist: initial?.physiotherapist ?? "", status: initial?.status ?? "confirmed", notes: initial?.notes ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [clash, setClash] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent, force = false) {
    e.preventDefault();
    if (!p) return setErr("Choose a patient");
    setBusy(true);
    setErr(null);
    try {
      const body = { ...f, patientId: p.id, physiotherapist: f.physiotherapist || null };
      if (initial) await put(`/appointments/${initial.id}`, body);
      else await post(`/appointments${force ? "?force=1" : ""}`, body);
      onDone();
    } catch (e) {
      setErr((e as Error).message);
      setClash(e instanceof ApiError && e.status === 409);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
      <Field label="Patient" className="sm:col-span-2"><PatientPicker value={p} onChange={setP} autoFocus={!p} /></Field>
      <Field label="Visit type">
        <select className="input" value={f.visitType} onChange={(e) => setF({ ...f, visitType: e.target.value as "clinic" | "home" })}><option value="clinic">Clinic visit</option><option value="home">Home visit</option></select>
      </Field>
      <Field label="Status">
        <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as AppointmentStatus })}>{APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", "-")}</option>)}</select>
      </Field>
      <Field label="Date"><input className="input" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} required /></Field>
      <Field label="Time"><input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} required /></Field>
      <Field label="Physiotherapist" className="sm:col-span-2">
        <select className="input" value={f.physiotherapist} onChange={(e) => setF({ ...f, physiotherapist: e.target.value })}><option value="">Not assigned</option>{settings?.physiotherapists.map((n) => <option key={n}>{n}</option>)}</select>
      </Field>
      <Field label="Notes (optional, non-clinical)" className="sm:col-span-2"><textarea className="input" rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <div className="sm:col-span-2"><ErrorNote error={err} /></div>
      <div className="flex flex-wrap gap-2 sm:col-span-2">
        <Button type="submit" loading={busy}>{initial ? "Save" : "Add appointment"}</Button>
        {clash && !initial && <Button type="button" variant="secondary" onClick={(e) => submit(e as unknown as FormEvent, true)}>Book anyway</Button>}
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}

const addDays = (iso: string, n: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return new Intl.DateTimeFormat("en-CA").format(d);
};

export function AppointmentsPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [start, setStart] = useState(todayLocal());
  const [status, setStatus] = useState("");
  const end = addDays(start, 6);
  const canReadInquiries = can("inquiries.read");
  const canWriteAppointments = can("appointments.write");
  const { data, reload } = useLoad(() => get<Appt[]>(`/appointments?from=${start}&to=${end}&status=${status}`), [start, status]);
  const { data: webPending, reload: reloadWebPending } = useLoad(
    () => (canReadInquiries ? get<InquiriesResponse>("/inquiries?status=pending&limit=20") : Promise.resolve(null)),
    [canReadInquiries],
  );
  const [editing, setEditing] = useState<Appt | "new" | null>(null);
  const [decidingWeb, setDecidingWeb] = useState<{ inquiry: AppointmentInquiry; mode: "confirm" | "decline" } | null>(null);
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (params.get("new") === "1" && canWriteAppointments) {
      setEditing("new");
      setParams({}, { replace: true });
    }
  }, [params, setParams, canWriteAppointments]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));

  async function quickStatus(a: Appt, s: AppointmentStatus) {
    await put(`/appointments/${a.id}`, { patientId: a.patient_id, visitType: a.visit_type, date: a.date, time: a.time, physiotherapist: a.physiotherapist, status: s, notes: a.notes });
    toast(`Marked ${s.replace("_", "-")}`);
    reload();
  }

  return (
    <div>
      <PageTitle
        title="Appointments"
        subtitle="Clinic & home appointment schedule, connected with live bookings from nammaphysiocentre.in."
        actions={
          <div className="flex flex-wrap gap-2">
            {canReadInquiries && (
              <Button variant="secondary" onClick={() => nav("/inquiries")}>
                <Globe className="h-4 w-4" /> Website requests{webPending && webPending.total > 0 ? ` (${webPending.total})` : ""}
              </Button>
            )}
            {canWriteAppointments && (
              <Button data-guide-id="appointments-new-btn" onClick={() => setEditing("new")}>
                <Plus className="h-4 w-4" /> New appointment
              </Button>
            )}
          </div>
        }
      />

      {webPending && !webPending.sync.configured && can("settings.write") && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50/85 px-4 py-3 text-sm text-amber-950">
          <p>
            <span className="font-semibold">Connect nammaphysiocentre.in:</span> Pair your live clinic website once so website appointment requests appear here automatically for 1-click approval and patient email confirmation.
          </p>
          <Button size="sm" onClick={() => nav("/inquiries")}>
            <Link2 className="h-3.5 w-3.5" /> Connect website
          </Button>
        </div>
      )}

      {webPending && webPending.items.length > 0 && (
        <div className="card mb-5 overflow-hidden border-teal-200 bg-teal-50/35">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-teal-200/70 bg-teal-50/80 px-4 py-3 sm:px-5">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-teal-700" />
              <h2 className="text-sm font-semibold text-navy-900">
                Website appointment requests awaiting approval ({webPending.total})
              </h2>
            </div>
            <Link to="/inquiries" className="text-xs font-semibold text-teal-800 hover:underline">
              View all in Inquiries
            </Link>
          </div>
          <ul className="divide-y divide-line/70">
            {webPending.items.slice(0, 6).map((inq) => (
              <li key={inq.reference} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-navy-900">{inq.patientName}</span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold capitalize text-teal-800 ring-1 ring-line">
                      {inq.visitType} visit
                    </span>
                    <code className="rounded bg-cream px-1.5 py-0.5 text-[11px] font-semibold text-navy-800">{inq.reference}</code>
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    Preferred: <strong className="text-navy-900">{fmtDate(inq.preferredDate)}</strong> · {inq.preferredTime} ·{" "}
                    <span className="num">{fmtInquiryMobile(inq.mobile)}</span>
                    {inq.reason ? ` · ${inq.reason}` : ""}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canWriteAppointments && webPending.sync.configured ? (
                    <>
                      <Button size="sm" onClick={() => setDecidingWeb({ inquiry: inq, mode: "confirm" })}>
                        <CheckCircle2 className="h-3.5 w-3.5" /> Approve &amp; email
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="!text-rose-700"
                        onClick={() => setDecidingWeb({ inquiry: inq, mode: "decline" })}
                      >
                        Decline
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => nav("/inquiries")}>
                      Review
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card mb-4 flex flex-wrap items-center gap-2 p-3 sm:gap-3" data-guide-id="appointments-filter-bar">
        <Button variant="secondary" size="sm" onClick={() => setStart(addDays(start, -7))} aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></Button>
        <Button variant="secondary" size="sm" onClick={() => setStart(todayLocal())}>Today</Button>
        <Button variant="secondary" size="sm" onClick={() => setStart(addDays(start, 7))} aria-label="Next week"><ChevronRight className="h-4 w-4" /></Button>
        <span className="text-sm font-semibold text-navy-900 sm:text-base">{fmtDate(start)} – {fmtDate(end)}</span>
        <select className="input w-full sm:ml-auto sm:!w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filter by status">
          <option value="">All statuses</option>{APPOINTMENT_STATUSES.map((s) => <option key={s} value={s}>{s.replace("_", "-")}</option>)}
        </select>
      </div>
      {data && data.length === 0 && <div className="card"><Empty icon={<CalendarDays className="h-5 w-5" />} title="No scheduled appointments in this 7-day window" /></div>}
      <div className="space-y-4">
        {days.map((d) => {
          const list = data?.filter((a) => a.date === d) ?? [];
          if (!list.length) return null;
          return (
            <div key={d} className="card overflow-hidden">
              <h2 className="border-b border-line bg-cream/50 px-4 py-3 text-sm font-semibold sm:bg-transparent sm:px-5">{new Date(d + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</h2>
              <ul className="divide-y divide-line/70 sm:hidden">
                {list.map((a) => (
                  <li key={a.id} className="flex gap-3 px-4 py-3.5">
                    <span className="grid h-12 w-14 shrink-0 place-items-center rounded-xl bg-navy-900 text-sm font-semibold text-white">{a.time}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <Link to={`/patients/${a.patient_id}`} className="truncate font-semibold text-navy-900">{a.patient_name}</Link>
                        <StatusBadge status={a.status} />
                      </div>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                        <span className="inline-flex items-center gap-1 capitalize">{a.visit_type === "home" ? <Home className="h-3.5 w-3.5" /> : <Stethoscope className="h-3.5 w-3.5" />}{a.visit_type}</span>
                        {a.website_reference && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200">
                            <Globe className="h-3 w-3" /> Website
                          </span>
                        )}
                        {a.physiotherapist && <span>{a.physiotherapist}</span>}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {a.patient_phone && (
                          <a href={`tel:${a.patient_phone.replace(/\s+/g, "")}`} className="inline-flex h-9 items-center gap-1.5 rounded-full bg-teal-50 px-3 text-xs font-semibold text-teal-800 ring-1 ring-teal-200">
                            <Phone className="h-3.5 w-3.5" /> Call
                          </a>
                        )}
                        {canWriteAppointments && <>
                          {a.status === "confirmed" && <button type="button" onClick={() => quickStatus(a, "completed")} className="h-9 rounded-full bg-navy-900 px-3.5 text-xs font-semibold text-white">Mark complete</button>}
                          {a.status === "requested" && <button type="button" onClick={() => quickStatus(a, "confirmed")} className="h-9 rounded-full bg-navy-900 px-3.5 text-xs font-semibold text-white">Confirm</button>}
                          <button type="button" onClick={() => setEditing(a)} className="h-9 rounded-full border border-line bg-white px-3.5 text-xs font-semibold text-navy-900">Edit</button>
                        </>}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto sm:block">
                <table className="table"><tbody>
                  {list.map((a) => (
                    <tr key={a.id}>
                      <td className="w-20 font-semibold text-navy-900">{a.time}</td>
                      <td>
                        <div className="flex flex-wrap items-center gap-2">
                          <Link to={`/patients/${a.patient_id}`} className="font-medium text-navy-900 hover:underline">{a.patient_name}</Link>
                          {a.website_reference && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-800 ring-1 ring-teal-200">
                              <Globe className="h-3 w-3" /> Website
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted">{a.patient_phone}</p>
                      </td>
                      <td className="capitalize">{a.visit_type}</td>
                      <td>{a.physiotherapist ?? "—"}</td>
                      <td><StatusBadge status={a.status} /></td>
                      <td className="text-right whitespace-nowrap">
                        {canWriteAppointments && <>
                          {a.status === "confirmed" && <Button size="sm" variant="ghost" onClick={() => quickStatus(a, "completed")}>Complete</Button>}
                          {a.status === "requested" && <Button size="sm" variant="ghost" onClick={() => quickStatus(a, "confirmed")}>Confirm</Button>}
                          <Button size="sm" variant="ghost" onClick={() => setEditing(a)}>Edit</Button>
                        </>}
                      </td>
                    </tr>
                  ))}
                </tbody></table>
              </div>
            </div>
          );
        })}
      </div>

      <ApproveWebsiteInquiryModal
        inquiry={decidingWeb?.inquiry ?? null}
        initialMode={decidingWeb?.mode ?? "confirm"}
        onClose={() => setDecidingWeb(null)}
        onCompleted={() => {
          const confirmedDate = decidingWeb?.inquiry.confirmedDate || decidingWeb?.inquiry.preferredDate;
          setDecidingWeb(null);
          if (confirmedDate && (confirmedDate < start || confirmedDate > end)) {
            setStart(confirmedDate);
          }
          reloadWebPending();
          reload();
        }}
      />

      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? "New appointment" : "Edit appointment"}>
        {editing && <AppointmentForm initial={editing === "new" ? undefined : editing} onCancel={() => setEditing(null)} onDone={() => (setEditing(null), reload(), toast("Appointment saved"))} />}
      </Modal>
    </div>
  );
}
