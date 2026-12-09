import { Router } from "express";
import { z } from "zod";
import {
  FEATURE_REGISTRY,
  getPermittedFeatures,
  hasAllPermissions,
  recognizeAssistantIntent,
  type AssistantContextualSuggestion,
  type AssistantResponse,
} from "../../shared/assistant-knowledge";
import { can, type Permission, type Role } from "../../shared/types";
import { audit } from "../auth";
import { isDue, listSnapshots } from "../backup";
import type { Ctx } from "../context";
import { nowIso, today } from "../db";
import { getInquirySyncStatus, listLocalInquiries } from "../inquiry-sync";
import { getKV, getSettings } from "../settings";

const querySchema = z.object({
  query: z.string().trim().min(1, "Enter a question or topic").max(400, "Question is too long"),
});

function inr(paise: number): string {
  const rupees = (Number(paise) || 0) / 100;
  return "₹" + rupees.toLocaleString("en-IN", { minimumFractionDigits: rupees % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}

function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtShortDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? iso + "T00:00:00Z" : iso);
  if (isNaN(+d)) return iso;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
}

function safeEcho(raw: string): string {
  if (/['";\\]|--|\/\*/.test(raw)) return "that search term";
  const cleaned = raw.replace(/[^\w\s./+-]/g, "").trim().slice(0, 48);
  return cleaned || "that search term";
}

function fmtSyncTime(iso: string | null | undefined): string {
  if (!iso) return "Never synchronized";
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

function roleSuggestedPrompts(role: Role): string[] {
  const prompts: string[] = [];
  if (can(role, "dashboard.financial")) {
    prompts.push("How much revenue did we generate today?");
    prompts.push("How much money did we collect this month?");
  }
  if (can(role, "appointments.read")) {
    prompts.push("Show today's appointments");
  }
  if (can(role, "invoices.read")) {
    prompts.push("Show all unpaid invoices");
  }
  if (can(role, "inquiries.read")) {
    prompts.push("Show the latest website inquiries");
  }
  if (can(role, "detailed_bills.read")) {
    prompts.push("Create a detailed physiotherapy bill");
  }
  return prompts.slice(0, 5);
}

function denyResponse(
  role: Role,
  intentId: string,
  sourceModule: string,
  requiredLabel: string,
): AssistantResponse & { error: string } {
  const msg = `Your role (${role}) does not have permission to access ${requiredLabel}.`;
  return {
    ok: false,
    error: msg,
    kind: "permission_denied",
    intentId,
    title: "Access restricted for your role",
    answer: `${msg} Please sign in as an authorised role or ask a clinic administrator if you need this report.`,
    sourceModule,
    actions: [{ label: "Go to Dashboard", route: "/", variant: "secondary" }],
    relatedQuestions: roleSuggestedPrompts(role),
  };
}

function buildFeatureGuideResponse(role: Role, featureId: string): { status: number; payload: AssistantResponse & { error?: string } } {
  const feat = FEATURE_REGISTRY.find((f) => f.id === featureId);
  if (!feat) {
    return {
      status: 200,
      payload: {
        ok: true,
        kind: "fallback",
        intentId: "unknown",
        title: "Topic not found",
        answer: "I couldn't locate that guide topic. Choose one of the supported clinic workflows below.",
        sourceModule: "Software Guide",
        actions: [{ label: "Go to Dashboard", route: "/" }],
        relatedQuestions: roleSuggestedPrompts(role),
      },
    };
  }

  if (!hasAllPermissions(role, feat.requiredPermissions)) {
    return {
      status: 403,
      payload: denyResponse(role, `guide:${feat.id}`, feat.module, feat.title),
    };
  }

  const actions: AssistantResponse["actions"] = [{ label: "Take me there", route: feat.route, variant: "primary" }];
  if (feat.walkthroughId) {
    actions.unshift({
      label: "Start interactive guide",
      walkthroughId: feat.walkthroughId,
      route: feat.route,
      variant: "primary",
    });
    actions[1] = { label: "Take me there", route: feat.route, variant: "secondary" };
  }

  return {
    status: 200,
    payload: {
      ok: true,
      kind: "guide",
      intentId: `guide:${feat.id}`,
      title: feat.title,
      answer: feat.summary,
      steps: [...feat.steps],
      sourceModule: feat.module,
      actions,
      relatedQuestions: feat.sampleQuestions.slice(0, 3),
    },
  };
}

export function assistantRoutes(ctx: Ctx) {
  const r = Router();

  /**
   * Verified, state-driven contextual shortcuts (Section 18).
   * Only emits shortcuts backed by actual DB rows and permitted for req.user.role.
   */
  r.get("/assistant/suggestions", async (req, res) => {
    const role = req.user!.role;
    const db = ctx.db;
    const t = today();
    const items: AssistantContextualSuggestion[] = [];

    const [apptRow, sync, out, unsigned, lastBackupAt] = await Promise.all([
      can(role, "appointments.read")
        ? (db
            .prepare("SELECT COUNT(*) c FROM appointments WHERE date = ? AND status IN ('requested','confirmed')")
            .get(t) as Promise<{ c: number }>)
        : Promise.resolve(null),
      can(role, "inquiries.read") ? getInquirySyncStatus(ctx) : Promise.resolve(null),
      can(role, "invoices.read")
        ? (db
            .prepare(
              "SELECT COUNT(*) c, COALESCE(SUM(total - paid), 0) s FROM invoices WHERE status IN ('unpaid','partial') AND (total - paid) > 0",
            )
            .get() as Promise<{ c: number; s: number }>)
        : Promise.resolve(null),
      can(role, "detailed_bills.read")
        ? (db
            .prepare(
              "SELECT COUNT(*) c FROM detailed_bills WHERE status IN ('draft','ready_for_signature') AND superseded_by_id IS NULL",
            )
            .get() as Promise<{ c: number }>)
        : Promise.resolve(null),
      can(role, "backups.manage") ? getKV(db, "last_backup_at") : Promise.resolve(null),
    ]);

    if (apptRow && Number(apptRow.c) > 0) {
      items.push({
        id: "today-appointments",
        title: "Today's appointments",
        detail: `${apptRow.c} active clinic/home session${Number(apptRow.c) === 1 ? "" : "s"} scheduled for ${fmtShortDate(t)}.`,
        badge: `${apptRow.c} today`,
        tone: "teal",
        actionLabel: "Open appointment register",
        route: "/appointments",
        query: "Show today's appointments",
      });
    }

    if (sync) {
      if (sync.totalInquiries > 0) {
        items.push({
          id: "website-inquiries",
          title: "Website inquiries available",
          detail: `${sync.totalInquiries} synchronized website ${sync.totalInquiries === 1 ? "inquiry" : "inquiries"} ready for review.`,
          badge: `${sync.totalInquiries} synced`,
          tone: "navy",
          actionLabel: "View inquiries",
          route: "/inquiries",
          query: "Show the latest website inquiries",
        });
      } else if (!sync.configured && can(role, "settings.write")) {
        items.push({
          id: "website-sync-unconfigured",
          title: "Website sync not connected",
          detail: "Pair website inquiry synchronization so online patient inquiries appear automatically.",
          tone: "amber",
          actionLabel: "Connect website",
          route: "/inquiries",
        });
      }
    }

    if (out && Number(out.c) > 0) {
      items.push({
        id: "outstanding-payments",
        title: "Outstanding payments",
        detail: `${out.c} unpaid or part-paid ${Number(out.c) === 1 ? "invoice" : "invoices"} (${inr(Number(out.s))} balance).`,
        badge: inr(Number(out.s)),
        tone: "rose",
        actionLabel: "Review balances",
        route: "/invoices?status=outstanding",
        query: "Show all unpaid invoices",
      });
    }

    if (unsigned && Number(unsigned.c) > 0) {
      items.push({
        id: "unsigned-detailed-bills",
        title: "Unsigned detailed bills",
        detail: `${unsigned.c} Detailed Physiotherapy ${Number(unsigned.c) === 1 ? "Bill awaits" : "Bills await"} signature or finalization.`,
        badge: `${unsigned.c} open`,
        tone: "amber",
        actionLabel: "Review documents",
        route: "/detailed-bills",
        query: "Show unsigned detailed bills",
      });
    }

    if (can(role, "backups.manage")) {
      const overdue = isDue(lastBackupAt);
      if (overdue) {
        items.push({
          id: "backup-overdue",
          title: "Backup overdue",
          detail: lastBackupAt
            ? `Last snapshot was recorded ${fmtSyncTime(lastBackupAt)}. Run a fresh snapshot and download an external copy.`
            : "No backup snapshot has been recorded yet. Create your first snapshot now.",
          badge: "Action advised",
          tone: "amber",
          actionLabel: "Open backup settings",
          route: "/settings?tab=backups",
          query: "When was our last backup?",
        });
      }
    }

    if (can(role, "signatures.manage")) {
      const settings = await getSettings(db);
      const savedSig = await db.prepare("SELECT 1 FROM saved_signatures WHERE user_id = ?").get(req.user!.id);
      const missing = [!savedSig && "your signature", can(role, "settings.write") && !settings.clinic.stampDataUrl && "the clinic stamp"].filter(Boolean);
      if (missing.length) {
        items.push({
          id: "setup-sign-stamp",
          title: "Set up Sign & stamp",
          detail: `Take one photo of ${missing.join(" and ")}. After that, bills you print or send on WhatsApp are signed and stamped automatically.`,
          badge: "2 photos",
          tone: "amber",
          actionLabel: "Set up now",
          route: "/settings?tab=sign",
          query: "How do I set up my sign and stamp?",
        });
      }
    }

    res.json({
      suggestions: items,
      prompts: roleSuggestedPrompts(role),
    });
  });

  /**
   * Deterministic, allowlisted local query & guidance endpoint.
   * Never executes dynamic SQL from user input; enforces server-side RBAC on every handler.
   */
  r.post("/assistant/query", async (req, res) => {
    const { query } = querySchema.parse(req.body);
    const role = req.user!.role;
    const db = ctx.db;
    const t = today();
    const freshnessNow = `Live local clinic database · Checked ${fmtSyncTime(nowIso())}`;

    const recognized = recognizeAssistantIntent(query);

    const enforce = async (perm: Permission, label: string, sourceModule: string): Promise<boolean> => {
      if (can(role, perm)) return true;
      await audit(ctx.db, req.user!, "assistant.permission_denied", "assistant", recognized.intentId, {
        requiredPermission: perm,
      });
      res.status(403).json(denyResponse(role, recognized.intentId, sourceModule, label));
      return false;
    };

    // 1. Medical advice boundary (Section 19)
    if (recognized.intentId === "medical_boundary") {
      return void res.json({
        ok: true,
        kind: "medical_boundary",
        intentId: "medical_boundary",
        title: "Administrative Software Guide Only",
        answer:
          "Secure Data Assistant is an administrative clinic software guide and authorised record-retrieval tool — it does not provide medical diagnoses, clinical exercise prescriptions, or treatment recommendations. Authorised clinicians can record their own clinical assessment notes inside a patient's profile.",
        sourceModule: "Clinical Safety Boundary",
        actions: can(role, "patients.read")
          ? [{ label: "Open Patients", route: "/patients", variant: "secondary" }]
          : [{ label: "Go to Dashboard", route: "/", variant: "secondary" }],
        relatedQuestions: roleSuggestedPrompts(role),
      } satisfies AssistantResponse);
    }

    // 2. Non-existent feature honesty (Section 19)
    if (recognized.intentId === "unsupported_feature") {
      return void res.json({
        ok: true,
        kind: "unsupported",
        intentId: "unsupported_feature",
        title: "Feature not part of Namma Physio Billing",
        answer:
          "That capability is not built into this billing software. Namma Physio Billing intentionally stays focused on private patient records, invoices, payments, date-wise Detailed Physiotherapy Bills, electronic signatures, local appointments, and read-only website inquiry synchronization (doctor email approvals are handled directly from Gmail on the website).",
        sourceModule: "System Capabilities",
        actions: [
          ...(can(role, "invoices.write") ? [{ label: "New invoice", route: "/invoices/new", variant: "primary" as const }] : []),
          ...(can(role, "inquiries.read") ? [{ label: "View website inquiries", route: "/inquiries", variant: "secondary" as const }] : []),
        ],
        relatedQuestions: roleSuggestedPrompts(role),
      } satisfies AssistantResponse);
    }

    // 3. Software guidance / How-to intents
    if (recognized.intentId === "feature_guide" && recognized.featureId) {
      const out = buildFeatureGuideResponse(role, recognized.featureId);
      if (out.status === 403) {
        await audit(ctx.db, req.user!, "assistant.permission_denied", "assistant", out.payload.intentId);
      }
      return void res.status(out.status).json(out.payload);
    }

    // 4. Revenue Today / Week / Month (Requires dashboard.financial)
    if (
      recognized.intentId === "revenue_today" ||
      recognized.intentId === "revenue_week" ||
      recognized.intentId === "revenue_month"
    ) {
      if (!(await enforce("dashboard.financial", "clinic revenue & collection metrics", "Dashboard & Reports"))) return;

      const from =
        recognized.intentId === "revenue_today"
          ? t
          : recognized.intentId === "revenue_week"
            ? addDays(t, -6)
            : t.slice(0, 8) + "01";
      const periodLabel =
        recognized.intentId === "revenue_today"
          ? `Today (${fmtShortDate(t)})`
          : recognized.intentId === "revenue_week"
            ? `Last 7 days (${fmtShortDate(from)} – ${fmtShortDate(t)})`
            : `This month (${fmtShortDate(from)} – ${fmtShortDate(t)})`;

      const [billedRow, collectedRow, outRow] = await Promise.all([
        db
          .prepare(
            "SELECT COALESCE(SUM(total), 0) s, COUNT(*) c FROM invoices WHERE status != 'void' AND invoice_date BETWEEN ? AND ?",
          )
          .get(from, t) as Promise<{ s: number; c: number }>,
        db
          .prepare("SELECT COALESCE(SUM(amount), 0) s, COUNT(*) c FROM payments WHERE paid_on BETWEEN ? AND ?")
          .get(from, t) as Promise<{ s: number; c: number }>,
        db
          .prepare(
            "SELECT COALESCE(SUM(total - paid), 0) s, COUNT(*) c FROM invoices WHERE status IN ('unpaid','partial') AND invoice_date BETWEEN ? AND ?",
          )
          .get(from, t) as Promise<{ s: number; c: number }>,
      ]);

      const billed = Number(billedRow.s);
      const collected = Number(collectedRow.s);
      const outPeriod = Number(outRow.s);
      const invCount = Number(billedRow.c);
      const payCount = Number(collectedRow.c);

      return void res.json({
        ok: true,
        kind: "data",
        intentId: recognized.intentId,
        title:
          recognized.intentId === "revenue_today"
            ? "Today's Revenue & Collections"
            : recognized.intentId === "revenue_week"
              ? "7-Day Revenue & Collections"
              : "Monthly Revenue & Collections",
        answer:
          invCount === 0 && payCount === 0
            ? `Zero invoices were billed and zero payments were collected during ${periodLabel}. (Detailed Physiotherapy Bills for insurance reimbursement are tracked separately and never counted as duplicate invoice revenue.)`
            : `During ${periodLabel}, the clinic billed ${inr(billed)} across ${invCount} ${invCount === 1 ? "invoice" : "invoices"} and collected ${inr(collected)} across ${payCount} ${payCount === 1 ? "payment" : "payments"}. Uncollected balance from invoices dated in this period is ${inr(outPeriod)}. (Detailed Physiotherapy Bills are excluded so reimbursement statements never double-count revenue.)`,
        dateRange: periodLabel,
        sourceModule: "Invoices & Payments (Reports)",
        freshness: freshnessNow,
        zeroResult: invCount === 0 && payCount === 0,
        metrics: [
          { label: "Collected payments", value: inr(collected), sublabel: `${payCount} receipt(s)`, tone: "teal" },
          { label: "Billed on invoices", value: inr(billed), sublabel: `${invCount} invoice(s)` },
          { label: "Period unpaid balance", value: inr(outPeriod), sublabel: `${outRow.c} open invoice(s)`, tone: outPeriod > 0 ? "rose" : "default" },
        ],
        actions: [
          { label: "Open Revenue Report", route: "/reports", variant: "primary" },
          { label: "View Invoices", route: "/invoices", variant: "secondary" },
        ],
        relatedQuestions: [
          "What is our total outstanding balance?",
          "Which physiotherapy services generated the most revenue?",
          "Show payment method breakdown",
        ],
      } satisfies AssistantResponse);
    }

    // 5. New patients registered this week (Requires patients.read)
    if (recognized.intentId === "patients_new_week") {
      if (!(await enforce("patients.read", "patient registration records", "Patients"))) return;
      const from = addDays(t, -6);
      const rows = (await db
        .prepare(
          `SELECT id, patient_code, name, phone, created_at
           FROM patients
           WHERE anonymised_at IS NULL AND substring(created_at, 1, 10) BETWEEN ? AND ?
           ORDER BY id DESC LIMIT 10`,
        )
        .all(from, t)) as { id: number; patient_code: string; name: string; phone: string | null; created_at: string }[];
      const countRow = (await db
        .prepare(
          "SELECT COUNT(*) c FROM patients WHERE anonymised_at IS NULL AND substring(created_at, 1, 10) BETWEEN ? AND ?",
        )
        .get(from, t)) as { c: number };
      const totalWeek = Number(countRow.c);

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "patients_new_week",
        title: "New Patients Registered (Last 7 Days)",
        answer:
          totalWeek === 0
            ? `Zero new patients were registered between ${fmtShortDate(from)} and ${fmtShortDate(t)}.`
            : `${totalWeek} new ${totalWeek === 1 ? "patient was" : "patients were"} registered between ${fmtShortDate(from)} and ${fmtShortDate(t)}.`,
        dateRange: `${fmtShortDate(from)} – ${fmtShortDate(t)}`,
        sourceModule: "Patients",
        freshness: freshnessNow,
        zeroResult: totalWeek === 0,
        metrics: [{ label: "New patients (7 days)", value: String(totalWeek), tone: "teal" }],
        table:
          rows.length > 0
            ? {
                headers: ["Patient", "ID", "Mobile", "Registered"],
                rows: rows.map((p) => [p.name, p.patient_code, p.phone ?? "—", fmtShortDate(p.created_at.slice(0, 10))]),
              }
            : undefined,
        actions: [
          { label: "Open Patients", route: "/patients", variant: "primary" },
          ...(can(role, "patients.write") ? [{ label: "Register new patient", route: "/patients?new=1", variant: "secondary" as const }] : []),
        ],
      } satisfies AssistantResponse);
    }

    // 6. Patient lookup & billing history (Requires patients.read; handles 0, 1, or multiple matches)
    if (recognized.intentId === "patient_lookup") {
      if (!(await enforce("patients.read", "patient records", "Patients"))) return;
      const q = (recognized.entityQuery ?? "").trim();
      if (!q) {
        const totalRow = (await db
          .prepare("SELECT COUNT(*) c FROM patients WHERE anonymised_at IS NULL")
          .get()) as { c: number };
        return void res.json({
          ok: true,
          kind: "guide",
          intentId: "patient_lookup",
          title: "Find an Existing Patient",
          answer: `There are currently ${totalRow.c} active patient records in the clinic database. Type a patient's name, 10-digit mobile number, or NPC-P code (for example: "Find patient Raghavendra" or "9845011234"), or open the Patients register directly.`,
          sourceModule: "Patients",
          freshness: freshnessNow,
          actions: [{ label: "Open Patients Register", route: "/patients", variant: "primary" }],
        } satisfies AssistantResponse);
      }

      const like = `%${q}%`;
      const digits = q.replace(/\D/g, "");
      const phoneLike = digits.length >= 4 ? `%${digits}%` : like;
      const matches = (await db
        .prepare(
          `SELECT p.id, p.patient_code, p.name, p.phone,
                  COALESCE((SELECT SUM(total) FROM invoices i WHERE i.patient_id = p.id AND i.status != 'void'), 0) AS billed,
                  COALESCE((SELECT SUM(paid) FROM invoices i WHERE i.patient_id = p.id AND i.status != 'void'), 0) AS paid,
                  COALESCE((SELECT SUM(total - paid) FROM invoices i WHERE i.patient_id = p.id AND i.status IN ('unpaid','partial')), 0) AS outstanding
           FROM patients p
           WHERE p.anonymised_at IS NULL
             AND (p.name LIKE ? OR p.patient_code LIKE ? OR COALESCE(regexp_replace(p.phone, '[^0-9]', '', 'g'), '') LIKE ? OR COALESCE(p.phone, '') LIKE ?)
           ORDER BY p.id DESC LIMIT 10`,
        )
        .all(like, like, phoneLike, like)) as {
        id: number;
        patient_code: string;
        name: string;
        phone: string | null;
        billed: number;
        paid: number;
        outstanding: number;
      }[];

      if (matches.length === 0) {
        return void res.json({
          ok: true,
          kind: "data",
          intentId: "patient_lookup",
          title: "No Matching Patient Record",
          answer: `Zero active patients matched "${safeEcho(q)}". Check the spelling or mobile digits, or register them as a new patient.`,
          sourceModule: "Patients",
          freshness: freshnessNow,
          zeroResult: true,
          actions: [
            { label: "Search in Patients", route: `/patients?q=${encodeURIComponent(safeEcho(q))}`, variant: "primary" },
            ...(can(role, "patients.write") ? [{ label: "Register new patient", route: "/patients?new=1", variant: "secondary" as const }] : []),
          ],
        } satisfies AssistantResponse);
      }

      if (matches.length > 1) {
        return void res.json({
          ok: true,
          kind: "disambiguation",
          intentId: "patient_lookup",
          title: `Multiple Patients Match "${safeEcho(q)}"`,
          answer: `Found ${matches.length} matching patient records. Please select the patient you want to inspect:`,
          sourceModule: "Patients",
          freshness: freshnessNow,
          disambiguation: matches.map((m) => ({
            label: `${m.name} (${m.patient_code})`,
            sublabel: `${m.phone ?? "No mobile"} · Outstanding: ${inr(Number(m.outstanding))}`,
            route: `/patients/${m.id}`,
            followUpQuery: `Find patient ${m.patient_code}`,
          })),
          actions: [{ label: "Open Patients List", route: `/patients?q=${encodeURIComponent(safeEcho(q))}`, variant: "secondary" }],
        } satisfies AssistantResponse);
      }

      const p = matches[0];
      const invs = (await db
        .prepare(
          `SELECT id, invoice_no, invoice_date, total, paid, status
           FROM invoices WHERE patient_id = ? ORDER BY id DESC LIMIT 6`,
        )
        .all(p.id)) as { id: number; invoice_no: string; invoice_date: string; total: number; paid: number; status: string }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "patient_lookup",
        title: `${p.name} (${p.patient_code})`,
        answer: `${p.name} (${p.phone ?? "no phone on file"}) has ${inr(Number(p.billed))} total billed, ${inr(Number(p.paid))} paid, and ${inr(Number(p.outstanding))} outstanding.`,
        sourceModule: "Patients & Billing History",
        freshness: freshnessNow,
        metrics: [
          { label: "Total billed", value: inr(Number(p.billed)) },
          { label: "Paid", value: inr(Number(p.paid)), tone: "teal" },
          { label: "Outstanding", value: inr(Number(p.outstanding)), tone: Number(p.outstanding) > 0 ? "rose" : "default" },
        ],
        table:
          invs.length > 0
            ? {
                headers: ["Invoice", "Date", "Total", "Paid", "Status"],
                rightAlignCols: [2, 3],
                rows: invs.map((i) => [i.invoice_no, fmtShortDate(i.invoice_date), inr(i.total), inr(i.paid), i.status]),
              }
            : undefined,
        actions: [
          { label: "Open Patient Profile", route: `/patients/${p.id}`, variant: "primary" },
          ...(can(role, "invoices.write") ? [{ label: "New Invoice", route: `/invoices/new?patient=${p.id}`, variant: "secondary" as const }] : []),
          ...(can(role, "detailed_bills.write") ? [{ label: "Detailed Bill", route: `/detailed-bills/new?patient=${p.id}`, variant: "secondary" as const }] : []),
        ],
      } satisfies AssistantResponse);
    }

    // 7. Restricted Clinical Notes query (Strictly requires clinical.read)
    if (recognized.intentId === "patient_clinical_notes") {
      if (!(await enforce("clinical.read", "restricted clinical & treatment notes", "Clinical Notes"))) return;
      const q = (recognized.entityQuery ?? "").trim();
      if (!q) {
        return void res.json({
          ok: true,
          kind: "guide",
          intentId: "patient_clinical_notes",
          title: "Treatment & Clinical Notes",
          answer:
            "Clinical notes are accessible to Administrators and Physiotherapists inside each patient's profile under the Treatment & clinical notes tab. Every access is recorded in the clinic audit log.",
          sourceModule: "Patients (Clinical Notes)",
          actions: [{ label: "Open Patients", route: "/patients", variant: "primary" }],
        } satisfies AssistantResponse);
      }

      const pat = (await db
        .prepare("SELECT id, patient_code, name FROM patients WHERE anonymised_at IS NULL AND (name LIKE ? OR patient_code LIKE ?) LIMIT 2")
        .all(`%${q}%`, `%${q}%`)) as { id: number; patient_code: string; name: string }[];
      if (pat.length === 0) {
        return void res.json({
          ok: true,
          kind: "data",
          intentId: "patient_clinical_notes",
          title: "Patient Not Found",
          answer: `No active patient matched "${safeEcho(q)}".`,
          sourceModule: "Clinical Notes",
          zeroResult: true,
          actions: [{ label: "Open Patients", route: "/patients" }],
        } satisfies AssistantResponse);
      }
      const target = pat[0];
      const notes = (await db
        .prepare(
          `SELECT cn.created_at, cn.note, u.display_name AS author
           FROM clinical_notes cn LEFT JOIN users u ON u.id = cn.author_id
           WHERE cn.patient_id = ? ORDER BY cn.id DESC LIMIT 3`,
        )
        .all(target.id)) as { created_at: string; note: string; author: string | null }[];
      await audit(ctx.db, req.user!, "clinical.read", "patient", target.id, { via: "assistant" });

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "patient_clinical_notes",
        title: `Clinical Notes — ${target.name} (${target.patient_code})`,
        answer:
          notes.length === 0
            ? `Zero clinical notes are recorded for ${target.name}.`
            : `Showing the ${notes.length} most recent clinical ${notes.length === 1 ? "note" : "notes"} for ${target.name} (access logged in audit trail).`,
        sourceModule: "Patients (Clinical Notes)",
        freshness: freshnessNow,
        zeroResult: notes.length === 0,
        table:
          notes.length > 0
            ? {
                headers: ["Date", "Author", "Clinical Note"],
                rows: notes.map((n) => [fmtShortDate(n.created_at.slice(0, 10)), n.author ?? "Clinician", n.note]),
              }
            : undefined,
        actions: [{ label: "Open Patient Record", route: `/patients/${target.id}`, variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 8. Unpaid Invoices & Outstanding Summary (Requires invoices.read; ageing buckets shown if reports.read)
    if (recognized.intentId === "invoices_unpaid" || recognized.intentId === "outstanding_summary") {
      if (!(await enforce("invoices.read", "invoice & balance records", "Invoices"))) return;
      const rows = (await db
        .prepare(
          `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid, GREATEST(0, i.total - i.paid) AS balance, i.status,
                  p.name AS patient_name, GREATEST(0, (?::date - i.invoice_date::date)) AS age_days
           FROM invoices i JOIN patients p ON p.id = i.patient_id
           WHERE i.status IN ('unpaid','partial') AND (i.total - i.paid) > 0
           ORDER BY i.invoice_date ASC, i.id DESC`,
        )
        .all(t)) as {
        id: number;
        invoice_no: string;
        invoice_date: string;
        total: number;
        paid: number;
        balance: number;
        status: string;
        patient_name: string;
        age_days: number;
      }[];

      const totalBalance = rows.reduce((s, r) => s + Number(r.balance), 0);
      const unpaidOnly = rows.filter((r) => r.status === "unpaid").length;
      const partialOnly = rows.filter((r) => r.status === "partial").length;
      const canSeeReports = can(role, "reports.read");

      const buckets = { "0–30 days": 0, "31–60 days": 0, "61–90 days": 0, "90+ days": 0 };
      for (const r of rows) {
        const age = Number(r.age_days);
        const key = age <= 30 ? "0–30 days" : age <= 60 ? "31–60 days" : age <= 90 ? "61–90 days" : "90+ days";
        buckets[key] += Number(r.balance);
      }

      return void res.json({
        ok: true,
        kind: "data",
        intentId: recognized.intentId,
        title: "Unpaid & Partially Paid Invoices",
        answer:
          rows.length === 0
            ? "All active invoices are settled — total outstanding balance is ₹0."
            : `There ${rows.length === 1 ? "is 1 open invoice" : `are ${rows.length} open invoices`} (${unpaidOnly} unpaid, ${partialOnly} partially paid) with a total outstanding balance of ${inr(totalBalance)}.`,
        dateRange: `As of ${fmtShortDate(t)}`,
        sourceModule: canSeeReports ? "Invoices & Outstanding Report" : "Invoices",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        metrics: [
          { label: "Total outstanding", value: inr(totalBalance), tone: totalBalance > 0 ? "rose" : "teal" },
          { label: "Unpaid invoices", value: String(unpaidOnly) },
          { label: "Partially paid", value: String(partialOnly) },
        ],
        chart:
          canSeeReports && totalBalance > 0
            ? Object.entries(buckets).map(([label, val]) => ({
                label,
                value: val,
                formatted: inr(val),
              }))
            : undefined,
        table:
          rows.length > 0
            ? {
                headers: ["Invoice", "Patient", "Date", "Total", "Outstanding"],
                rightAlignCols: [3, 4],
                rows: rows.slice(0, 8).map((r) => [
                  r.invoice_no,
                  r.patient_name,
                  fmtShortDate(r.invoice_date),
                  inr(Number(r.total)),
                  inr(Number(r.balance)),
                ]),
                caption: rows.length > 8 ? `Showing oldest 8 of ${rows.length} open invoices.` : undefined,
              }
            : undefined,
        actions: [
          { label: "Open Outstanding Invoices", route: "/invoices?status=outstanding", variant: "primary" },
          ...(canSeeReports ? [{ label: "Open Ageing Report", route: "/reports?tab=outstanding", variant: "secondary" as const }] : []),
        ],
      } satisfies AssistantResponse);
    }

    // 9. Specific Invoice / Receipt Lookup (Requires invoices.read)
    if (recognized.intentId === "invoice_lookup") {
      if (!(await enforce("invoices.read", "invoice records", "Invoices"))) return;
      const q = (recognized.entityQuery ?? "").trim();
      if (!q) {
        return void res.json({
          ok: true,
          kind: "guide",
          intentId: "invoice_lookup",
          title: "Find an Invoice or Receipt",
          answer:
            'Enter an invoice number (e.g. "NPC/2026-27/0001"), receipt number ("RCPT/2026-27/0001"), or patient name, or open the Invoices module to search and filter.',
          sourceModule: "Invoices",
          actions: [{ label: "Open Invoices", route: "/invoices", variant: "primary" }],
        } satisfies AssistantResponse);
      }

      if (/^RCPT\//i.test(q)) {
        const pay = (await db
          .prepare(
            `SELECT pay.id, pay.receipt_no, pay.amount, pay.method, pay.paid_on, i.invoice_no, i.id AS invoice_id, p.name AS patient_name
             FROM payments pay JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id
             WHERE pay.receipt_no LIKE ? LIMIT 5`,
          )
          .all(`%${q}%`)) as {
          id: number;
          receipt_no: string;
          amount: number;
          method: string;
          paid_on: string;
          invoice_no: string;
          invoice_id: number;
          patient_name: string;
        }[];
        if (pay.length === 0) {
          return void res.json({
            ok: true,
            kind: "data",
            intentId: "invoice_lookup",
            title: "Receipt Not Found",
            answer: `Zero receipts matched "${safeEcho(q)}".`,
            sourceModule: "Payments & Receipts",
            zeroResult: true,
            actions: [{ label: "Open Invoices", route: "/invoices" }],
          } satisfies AssistantResponse);
        }
        const rec = pay[0];
        return void res.json({
          ok: true,
          kind: "data",
          intentId: "invoice_lookup",
          title: `Receipt ${rec.receipt_no}`,
          answer: `Receipt ${rec.receipt_no} recorded ${inr(rec.amount)} via ${rec.method} on ${fmtShortDate(rec.paid_on)} for ${rec.patient_name} (Invoice ${rec.invoice_no}).`,
          sourceModule: "Payments & Receipts",
          freshness: freshnessNow,
          actions: [
            { label: "Open Receipt", route: `/receipts/${rec.id}`, variant: "primary" },
            { label: "Open Invoice", route: `/invoices/${rec.invoice_id}`, variant: "secondary" },
          ],
        } satisfies AssistantResponse);
      }

      const invs = (await db
        .prepare(
          `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid, i.status, p.name AS patient_name
           FROM invoices i JOIN patients p ON p.id = i.patient_id
           WHERE i.invoice_no LIKE ? OR p.name LIKE ?
           ORDER BY i.id DESC LIMIT 6`,
        )
        .all(`%${q}%`, `%${q}%`)) as {
        id: number;
        invoice_no: string;
        invoice_date: string;
        total: number;
        paid: number;
        status: string;
        patient_name: string;
      }[];

      if (invs.length === 0) {
        return void res.json({
          ok: true,
          kind: "data",
          intentId: "invoice_lookup",
          title: "No Matching Invoices",
          answer: `Zero invoices matched "${safeEcho(q)}".`,
          sourceModule: "Invoices",
          zeroResult: true,
          actions: [{ label: "Open Invoices", route: "/invoices" }],
        } satisfies AssistantResponse);
      }

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "invoice_lookup",
        title: invs.length === 1 ? `Invoice ${invs[0].invoice_no}` : `Invoices Matching "${safeEcho(q)}"`,
        answer:
          invs.length === 1
            ? `Invoice ${invs[0].invoice_no} for ${invs[0].patient_name} (${fmtShortDate(invs[0].invoice_date)}): Total ${inr(invs[0].total)}, Paid ${inr(invs[0].paid)}, Outstanding ${inr(Math.max(0, invs[0].total - invs[0].paid))} (${invs[0].status}).`
            : `Found ${invs.length} invoices matching "${safeEcho(q)}".`,
        sourceModule: "Invoices",
        freshness: freshnessNow,
        table: {
          headers: ["Invoice", "Patient", "Date", "Total", "Outstanding", "Status"],
          rightAlignCols: [3, 4],
          rows: invs.map((i) => [
            i.invoice_no,
            i.patient_name,
            fmtShortDate(i.invoice_date),
            inr(i.total),
            inr(Math.max(0, i.total - i.paid)),
            i.status,
          ]),
        },
        actions:
          invs.length === 1
            ? [{ label: `Open ${invs[0].invoice_no}`, route: `/invoices/${invs[0].id}`, variant: "primary" }]
            : [{ label: "Open Invoices List", route: "/invoices", variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 10. Payment History / Receipts (Requires invoices.read)
    if (recognized.intentId === "payment_history") {
      if (!(await enforce("invoices.read", "payment & receipt history", "Payments & Receipts"))) return;
      const rows = (await db
        .prepare(
          `SELECT pay.id, pay.receipt_no, pay.paid_on, pay.amount, pay.method, i.invoice_no, p.name AS patient_name
           FROM payments pay JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id
           ORDER BY pay.paid_on DESC, pay.id DESC LIMIT 8`,
        )
        .all()) as {
        id: number;
        receipt_no: string;
        paid_on: string;
        amount: number;
        method: string;
        invoice_no: string;
        patient_name: string;
      }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "payment_history",
        title: "Recent Payments & Receipts",
        answer:
          rows.length === 0
            ? "Zero payment receipts have been recorded yet."
            : `Showing the ${rows.length} most recent payment receipts recorded in the clinic.`,
        sourceModule: "Payments & Receipts",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        table:
          rows.length > 0
            ? {
                headers: ["Receipt", "Date", "Patient", "Method", "Amount"],
                rightAlignCols: [4],
                rows: rows.map((p) => [p.receipt_no, fmtShortDate(p.paid_on), p.patient_name, p.method, inr(p.amount)]),
              }
            : undefined,
        actions: [
          ...(rows[0] ? [{ label: `Open Latest Receipt (${rows[0].receipt_no})`, route: `/receipts/${rows[0].id}`, variant: "primary" as const }] : []),
          { label: "Open Invoices", route: "/invoices", variant: "secondary" },
        ],
      } satisfies AssistantResponse);
    }

    // 11. Top Physiotherapy Services by Revenue (Requires reports.read)
    if (recognized.intentId === "top_services") {
      if (!(await enforce("reports.read", "service revenue analytics", "Reports"))) return;
      const rows = (await db
        .prepare(
          `SELECT COALESCE(s.name, ii.description) AS service,
                  SUM(ii.quantity) AS sessions,
                  SUM(ii.total) AS total,
                  COUNT(DISTINCT ii.invoice_id) AS invoices
           FROM invoice_items ii
           JOIN invoices i ON i.id = ii.invoice_id
           LEFT JOIN services s ON s.id = ii.service_id
           WHERE i.status != 'void'
           GROUP BY service
           ORDER BY total DESC LIMIT 8`,
        )
        .all()) as { service: string; sessions: number; total: number; invoices: number }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "top_services",
        title: "Top Physiotherapy Services by Billed Revenue",
        answer:
          rows.length === 0
            ? "Zero non-void invoice line items are recorded yet."
            : `Top revenue-generating service is "${rows[0].service}" with ${inr(Number(rows[0].total))} across ${rows[0].sessions} billed session(s)/unit(s).`,
        dateRange: "All non-void clinic invoices",
        sourceModule: "Reports → Services",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        chart: rows.slice(0, 5).map((r) => ({
          label: r.service,
          value: Number(r.total),
          formatted: inr(Number(r.total)),
        })),
        table:
          rows.length > 0
            ? {
                headers: ["Service", "Sessions/Qty", "Invoices", "Revenue"],
                rightAlignCols: [1, 2, 3],
                rows: rows.map((r) => [r.service, Number(r.sessions), Number(r.invoices), inr(Number(r.total))]),
              }
            : undefined,
        actions: [{ label: "Open Services Report", route: "/reports?tab=services", variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 12. Payment Methods (Available methods for staff; financial breakdown for Admin)
    if (recognized.intentId === "payment_methods_breakdown") {
      const settings = await getSettings(db);
      if (!can(role, "reports.read")) {
        if (/available|supported|what\s+payment\s+methods|explain/i.test(query)) {
          return void res.json({
            ok: true,
            kind: "guide",
            intentId: "payment_methods_breakdown",
            title: "Accepted Clinic Payment Methods",
            answer: `Configured payment methods are: ${settings.paymentMethods.join(", ")}. You can select any of these when recording a full or partial payment on an invoice.`,
            sourceModule: "Payments & Settings",
            actions: [{ label: "Open Outstanding Invoices", route: "/invoices?status=outstanding", variant: "primary" }],
          } satisfies AssistantResponse);
        }
        if (!(await enforce("reports.read", "payment-method collection totals", "Reports"))) return;
      }

      const monthStart = t.slice(0, 8) + "01";
      const rows = (await db
        .prepare(
          "SELECT method, COALESCE(SUM(amount), 0) total, COUNT(*) count FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY method ORDER BY total DESC",
        )
        .all(monthStart, t)) as { method: string; total: number; count: number }[];
      const grand = rows.reduce((s, r) => s + Number(r.total), 0);

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "payment_methods_breakdown",
        title: "Payment-Method Breakdown (This Month)",
        answer:
          rows.length === 0
            ? `Zero payments collected between ${fmtShortDate(monthStart)} and ${fmtShortDate(t)}. Accepted methods: ${settings.paymentMethods.join(", ")}.`
            : `Collected ${inr(grand)} this month across ${rows.length} payment method(s). Accepted methods: ${settings.paymentMethods.join(", ")}.`,
        dateRange: `${fmtShortDate(monthStart)} – ${fmtShortDate(t)}`,
        sourceModule: "Reports → Payment methods",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        chart: rows.map((r) => ({ label: r.method, value: Number(r.total), formatted: inr(Number(r.total)) })),
        table:
          rows.length > 0
            ? {
                headers: ["Method", "Payments", "Collected"],
                rightAlignCols: [1, 2],
                rows: rows.map((r) => [r.method, Number(r.count), inr(Number(r.total))]),
              }
            : undefined,
        actions: [{ label: "Open Payment Methods Report", route: "/reports?tab=methods", variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 13. Patient-Wise Billing Report (Requires reports.read)
    if (recognized.intentId === "patient_billing_report") {
      if (!(await enforce("reports.read", "patient-wise financial billing report", "Reports"))) return;
      const rows = (await db
        .prepare(
          `SELECT p.patient_code, p.name, COUNT(i.id) invoices, COALESCE(SUM(i.total),0) billed, COALESCE(SUM(i.paid),0) paid,
                  COALESCE(SUM(CASE WHEN i.status IN ('unpaid','partial') THEN i.total - i.paid ELSE 0 END), 0) outstanding
           FROM patients p JOIN invoices i ON i.patient_id = p.id
           WHERE i.status != 'void' GROUP BY p.id ORDER BY billed DESC LIMIT 8`,
        )
        .all()) as {
        patient_code: string;
        name: string;
        invoices: number;
        billed: number;
        paid: number;
        outstanding: number;
      }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "patient_billing_report",
        title: "Patient-Wise Billing Summary",
        answer:
          rows.length === 0
            ? "Zero billed patients found."
            : `Showing top ${rows.length} patient(s) ordered by total billed amount.`,
        sourceModule: "Reports → Patient billing",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        table:
          rows.length > 0
            ? {
                headers: ["Patient", "Invoices", "Billed", "Paid", "Outstanding"],
                rightAlignCols: [1, 2, 3, 4],
                rows: rows.map((r) => [
                  `${r.name} (${r.patient_code})`,
                  Number(r.invoices),
                  inr(Number(r.billed)),
                  inr(Number(r.paid)),
                  inr(Number(r.outstanding)),
                ]),
              }
            : undefined,
        actions: [{ label: "Open Patient Billing Report", route: "/reports?tab=patients", variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 14. Detailed Physiotherapy Bills Status & Document Lookup (Requires detailed_bills.read)
    if (recognized.intentId === "detailed_bills_status") {
      if (!(await enforce("detailed_bills.read", "Detailed Physiotherapy Bills", "Detailed Physiotherapy Bills"))) return;
      const hint = (recognized.entityQuery ?? "").trim();
      const rows = (await db
        .prepare(
          `SELECT db.id, db.bill_no, db.patient_name, db.bill_date, db.total_sessions, db.total_amount, db.status, db.signed_at,
                  EXISTS(SELECT 1 FROM document_signatures ds WHERE ds.doc_type = 'detailed_bill' AND ds.doc_id = db.id) AS has_sig
           FROM detailed_bills db
           WHERE db.superseded_by_id IS NULL
           ORDER BY db.id DESC LIMIT 20`,
        )
        .all()) as {
        id: number;
        bill_no: string;
        patient_name: string;
        bill_date: string;
        total_sessions: number;
        total_amount: number;
        status: string;
        signed_at: string | null;
        has_sig: boolean | number;
      }[];

      const filtered =
        hint === "unsigned"
          ? rows.filter((r) => r.status === "draft" || r.status === "ready_for_signature" || !r.has_sig)
          : hint === "finalized"
            ? rows.filter((r) => r.status === "finalized" || r.status === "shared")
            : hint === "signed"
              ? rows.filter((r) => Boolean(r.has_sig) || r.status === "signed" || r.status === "finalized" || r.status === "shared")
              : /^NPB/i.test(hint)
                ? rows.filter((r) => r.bill_no.toLowerCase().includes(hint.toLowerCase()))
                : rows;

      const unsignedCount = rows.filter((r) => r.status === "draft" || r.status === "ready_for_signature").length;
      const finalizedCount = rows.filter((r) => r.status === "finalized" || r.status === "shared").length;

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "detailed_bills_status",
        title:
          hint === "unsigned"
            ? "Unsigned Detailed Physiotherapy Bills"
            : hint === "finalized"
              ? "Finalized Detailed Physiotherapy Bills"
              : "Detailed Physiotherapy Bills Overview",
        answer:
          filtered.length === 0
            ? "Zero Detailed Physiotherapy Bills match that filter."
            : `Found ${filtered.length} matching Detailed Physiotherapy ${filtered.length === 1 ? "Bill" : "Bills"} (${unsignedCount} awaiting signature, ${finalizedCount} finalized/shared across active statements). Note: Detailed Bills are reimbursement/treatment statements and are never double-counted as invoice revenue.`,
        sourceModule: "Detailed Physiotherapy Bills",
        freshness: freshnessNow,
        zeroResult: filtered.length === 0,
        metrics: [
          { label: "Matching statements", value: String(filtered.length) },
          { label: "Unsigned / draft", value: String(unsignedCount), tone: unsignedCount > 0 ? "amber" : "default" },
          { label: "Finalized / shared", value: String(finalizedCount), tone: "teal" },
        ],
        table:
          filtered.length > 0
            ? {
                headers: ["Bill No", "Patient", "Sessions", "Amount", "Signed", "Status"],
                rightAlignCols: [2, 3],
                rows: filtered.slice(0, 8).map((b) => [
                  b.bill_no,
                  b.patient_name,
                  b.total_sessions,
                  inr(b.total_amount),
                  b.has_sig ? "Yes" : "No",
                  b.status.replace(/_/g, " "),
                ]),
              }
            : undefined,
        actions: [
          { label: "Open Detailed Bills", route: "/detailed-bills", variant: "primary" },
          ...(can(role, "detailed_bills.write")
            ? [{ label: "New Detailed Bill", route: "/detailed-bills/new", variant: "secondary" as const }]
            : []),
        ],
      } satisfies AssistantResponse);
    }

    // 15. Appointments (Today, Upcoming, Completed, No-Show)
    if (
      recognized.intentId === "appointments_today" ||
      recognized.intentId === "appointments_upcoming" ||
      recognized.intentId === "appointments_completed" ||
      recognized.intentId === "appointments_noshow"
    ) {
      if (!(await enforce("appointments.read", "appointment schedule", "Appointments"))) return;

      let sql = "";
      let params: unknown[] = [];
      let title = "Today's Appointments";
      let rangeLabel = fmtShortDate(t);

      if (recognized.intentId === "appointments_today") {
        sql = `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, p.name AS patient_name
               FROM appointments a JOIN patients p ON p.id = a.patient_id
               WHERE a.date = ? AND a.status != 'cancelled' ORDER BY a.time ASC`;
        params = [t];
      } else if (recognized.intentId === "appointments_upcoming") {
        title = "Upcoming Scheduled Appointments";
        rangeLabel = `From ${fmtShortDate(t)} onwards`;
        sql = `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, p.name AS patient_name
               FROM appointments a JOIN patients p ON p.id = a.patient_id
               WHERE a.date >= ? AND a.status IN ('requested','confirmed') ORDER BY a.date ASC, a.time ASC LIMIT 12`;
        params = [t];
      } else if (recognized.intentId === "appointments_completed") {
        title = "Completed Physiotherapy Appointments";
        rangeLabel = "Recent completed sessions";
        sql = `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, p.name AS patient_name
               FROM appointments a JOIN patients p ON p.id = a.patient_id
               WHERE a.status = 'completed' ORDER BY a.date DESC, a.time DESC LIMIT 12`;
      } else {
        title = "No-Show Appointments";
        rangeLabel = "All recorded no-show slots";
        sql = `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, p.name AS patient_name
               FROM appointments a JOIN patients p ON p.id = a.patient_id
               WHERE a.status = 'no_show' ORDER BY a.date DESC, a.time DESC LIMIT 12`;
      }

      const rows = (await db.prepare(sql).all(...params)) as {
        id: number;
        date: string;
        time: string;
        visit_type: string;
        status: string;
        physiotherapist: string | null;
        patient_name: string;
      }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: recognized.intentId,
        title,
        answer:
          rows.length === 0
            ? `Zero appointments found for "${title}".`
            : `${rows.length} ${rows.length === 1 ? "appointment" : "appointments"} matched (${rows.filter((r) => r.visit_type === "home").length} home visit, ${rows.filter((r) => r.visit_type === "clinic").length} clinic visit).`,
        dateRange: rangeLabel,
        sourceModule: "Appointments",
        freshness: freshnessNow,
        zeroResult: rows.length === 0,
        table:
          rows.length > 0
            ? {
                headers: ["Date", "Time", "Patient", "Visit", "Physiotherapist", "Status"],
                rows: rows.map((a) => [
                  fmtShortDate(a.date),
                  a.time,
                  a.patient_name,
                  a.visit_type,
                  a.physiotherapist ?? "—",
                  a.status.replace("_", "-"),
                ]),
              }
            : undefined,
        actions: [
          { label: "Open Appointments", route: "/appointments", variant: "primary" },
          ...(can(role, "appointments.write")
            ? [{ label: "Guide: Schedule appointment", walkthroughId: "manage-appointments", route: "/appointments", variant: "secondary" as const }]
            : []),
        ],
      } satisfies AssistantResponse);
    }

    // 16. Website Appointment Inquiries & Sync Status (Requires inquiries.read)
    if (
      recognized.intentId === "inquiries_summary" ||
      recognized.intentId === "inquiries_home" ||
      recognized.intentId === "inquiries_clinic" ||
      recognized.intentId === "inquiries_lookup" ||
      recognized.intentId === "inquiries_sync_status"
    ) {
      if (!(await enforce("inquiries.read", "website appointment inquiries", "Appointment Inquiries"))) return;
      const sync = await getInquirySyncStatus(ctx);
      const offlineWarning =
        sync.state === "offline"
          ? "Currently offline — results reflect locally synchronized records and may not include the latest website submissions until internet reconnects."
          : sync.configured
            ? `Automatic sync connected (${sync.websiteUrl}) · Last synced: ${fmtSyncTime(sync.lastSyncAt)}`
            : "Website sync is not connected yet — showing locally stored records only.";

      if (recognized.intentId === "inquiries_sync_status") {
        const statusExplanation = !sync.configured
          ? "Website synchronization has not been paired yet. An Administrator can click Connect website on the Appointment Inquiries screen using the website admin password or sync token."
          : sync.state === "offline"
            ? `The billing app is currently offline. Last successful sync was ${fmtSyncTime(sync.lastSyncAt)}. Pending inquiries remain safely stored on the website and will transfer automatically once internet reconnects.`
            : sync.state === "auth_error" || sync.state === "error"
              ? `Website sync reported an issue (${sync.lastError ?? sync.state}). Click Sync now or reconnect in Sync settings.`
              : `Website synchronization is healthy (${sync.totalInquiries} inquiries stored locally). Last synced: ${fmtSyncTime(sync.lastSyncAt)}.`;

        return void res.json({
          ok: true,
          kind: "data",
          intentId: "inquiries_sync_status",
          title: "Website Inquiry Synchronization Status",
          answer: statusExplanation,
          sourceModule: "Appointment Inquiries",
          freshness: offlineWarning,
          metrics: [
            { label: "Sync state", value: sync.state, tone: sync.state === "idle" || sync.state === "syncing" ? "teal" : "amber" },
            { label: "Stored locally", value: String(sync.totalInquiries) },
            { label: "Last sync", value: sync.lastSyncAt ? fmtShortDate(sync.lastSyncAt.slice(0, 10)) : "Never" },
          ],
          actions: [{ label: "Open Appointment Inquiries", route: "/inquiries", variant: "primary" }],
        } satisfies AssistantResponse);
      }

      const visitFilter =
        recognized.intentId === "inquiries_home"
          ? "home"
          : recognized.intentId === "inquiries_clinic"
            ? "clinic"
            : "";
      const q = recognized.intentId === "inquiries_lookup" ? recognized.entityQuery ?? "" : "";
      const list = await listLocalInquiries(db, { q, visitType: visitFilter, limit: 10 });

      return void res.json({
        ok: true,
        kind: "data",
        intentId: recognized.intentId,
        title:
          visitFilter === "home"
            ? "Home Visit Website Inquiries"
            : visitFilter === "clinic"
              ? "Clinic Visit Website Inquiries"
              : q
                ? `Website Inquiries Matching "${safeEcho(q)}"`
                : "Latest Website Appointment Inquiries",
        answer:
          list.total === 0
            ? `Zero locally synchronized website inquiries matched${q ? ` "${safeEcho(q)}"` : ""}. ${sync.state === "offline" ? "Note: You are currently offline, so newer website submissions will appear after reconnecting." : ""}`
            : `${list.total} synchronized website ${list.total === 1 ? "inquiry" : "inquiries"} found. Note: Website inquiries are separate from scheduled clinic appointments — use Enroll as patient on /inquiries to verify consent and create a patient record.`,
        sourceModule: "Appointment Inquiries",
        freshness: offlineWarning,
        zeroResult: list.total === 0,
        table:
          list.items.length > 0
            ? {
                headers: ["Reference", "Patient", "Mobile", "Visit", "Preferred Slot"],
                rows: list.items.slice(0, 8).map((i) => [
                  i.reference,
                  i.patientName,
                  i.mobile,
                  i.visitType,
                  `${fmtShortDate(i.preferredDate)} · ${i.preferredTime}`,
                ]),
              }
            : undefined,
        actions: [
          { label: "Open Appointment Inquiries", route: "/inquiries", variant: "primary" },
          { label: "Guide: Check & enroll inquiries", walkthroughId: "check-inquiries", route: "/inquiries", variant: "secondary" },
        ],
      } satisfies AssistantResponse);
    }

    // 17. Backups Health & Snapshots (Requires backups.manage; never exposes secrets)
    if (recognized.intentId === "backups_status") {
      if (!(await enforce("backups.manage", "database backup status & configuration", "Settings → Backups"))) return;
      const [lastBackupAt, lastError, snapshots] = await Promise.all([
        getKV(db, "last_backup_at"),
        getKV(db, "last_backup_error"),
        listSnapshots(db),
      ]);
      const overdue = isDue(lastBackupAt);

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "backups_status",
        title: "Database Backup Status",
        answer: lastBackupAt
          ? `Latest backup snapshot completed ${fmtSyncTime(lastBackupAt)} (${snapshots.length} snapshots retained). ${overdue ? "A new snapshot is due — open Backups to run a manual snapshot and download an off-site copy." : "Automatic daily snapshot schedule is healthy."}${lastError ? ` Last warning: ${lastError}` : ""}`
          : "Zero backup snapshots have been recorded yet. Open Settings → Backups to create an immediate snapshot and download an external backup file.",
        sourceModule: "Settings → Backups",
        freshness: freshnessNow,
        zeroResult: snapshots.length === 0,
        metrics: [
          { label: "Schedule health", value: overdue ? "Backup due" : "Up to date", tone: overdue ? "amber" : "teal" },
          { label: "Retained snapshots", value: String(snapshots.length) },
        ],
        table:
          snapshots.length > 0
            ? {
                headers: ["Snapshot", "Kind", "Created", "Size"],
                rightAlignCols: [3],
                rows: snapshots.slice(0, 5).map((s) => [`#${s.id}`, s.kind, fmtSyncTime(s.at), `${Math.max(1, Math.round(s.size / 1024))} KB`]),
              }
            : undefined,
        actions: [
          { label: "Open Backup Settings", route: "/settings?tab=backups", variant: "primary" },
          { label: "Guide: Backups", walkthroughId: "configure-backups", route: "/settings?tab=backups", variant: "secondary" },
        ],
      } satisfies AssistantResponse);
    }

    // 18. Recent Audit Log Summary (Requires audit.read; never exposes secrets)
    if (recognized.intentId === "audit_recent") {
      if (!(await enforce("audit.read", "clinic security audit log", "Settings → Audit log"))) return;
      const rows = (await db
        .prepare("SELECT at, username, action, entity, entity_id FROM audit_log ORDER BY id DESC LIMIT 8")
        .all()) as { at: string; username: string | null; action: string; entity: string | null; entity_id: string | null }[];

      return void res.json({
        ok: true,
        kind: "data",
        intentId: "audit_recent",
        title: "Recent Security Audit Entries",
        answer: `Showing the ${rows.length} most recent audit log events.`,
        sourceModule: "Settings → Audit log",
        freshness: freshnessNow,
        table:
          rows.length > 0
            ? {
                headers: ["Time", "Staff", "Action", "Target"],
                rows: rows.map((a) => [
                  fmtSyncTime(a.at),
                  a.username ?? "system",
                  a.action,
                  [a.entity, a.entity_id].filter(Boolean).join(" #") || "—",
                ]),
              }
            : undefined,
        actions: [{ label: "Open Full Audit Log", route: "/settings?tab=audit", variant: "primary" }],
      } satisfies AssistantResponse);
    }

    // 19. Helpful Fallback with Permitted Alternatives (Section 19)
    const permittedFeatures = getPermittedFeatures(role).slice(0, 4);
    return void res.json({
      ok: true,
      kind: "fallback",
      intentId: "unknown",
      title: "Here is what I can help you with",
      answer:
        "I didn't match that exact phrasing to a clinic query or workflow. Try one of the supported questions for your role below, or browse Guide Me for step-by-step walkthroughs.",
      sourceModule: "Secure Data Assistant",
      actions: permittedFeatures.map((f, idx) => ({
        label: f.title,
        route: f.route,
        walkthroughId: f.walkthroughId,
        variant: idx === 0 ? ("primary" as const) : ("secondary" as const),
      })),
      relatedQuestions: roleSuggestedPrompts(role),
    } satisfies AssistantResponse);
  });

  return r;
}
