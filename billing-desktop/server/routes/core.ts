import { Router, type Request } from "express";
import { z } from "zod";
import { BillingError, calcInvoice, financialYear, formatDocNumber, paymentStatus } from "../../shared/billing";
import { can } from "../../shared/types";
import { audit, requirePerm } from "../auth";
import type { Ctx } from "../context";
import { nowIso, today, type DB } from "../db";
import { decideWebsiteInquiry, maybeSyncInquiriesThrottled } from "../inquiry-sync";
import { getKV, getSettings, setKV } from "../settings";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const dateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const optStr = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => (v ? v : null));
const id = (req: Request) => {
  const n = Number(req.params.id);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, "Invalid id");
  return n;
};

/** Allocates the next sequence number atomically (call inside a transaction). */
export async function nextSeq(db: DB, key: string) {
  const n = Number((await getKV(db, key)) ?? "0") + 1;
  (await setKV(db, key, String(n)));
  return n;
}

async function nextDocNumber(db: DB, kind: "invoice" | "receipt", date: string) {
  const s = (await getSettings(db));
  const fy = s.invoice.resetEachFinancialYear ? financialYear(date) : null;
  const prefix = kind === "invoice" ? s.invoice.prefix : s.invoice.receiptPrefix;
  const key = `seq:${kind}:${fy ?? "all"}`;
  for (;;) {
    const no = formatDocNumber(prefix, fy, (await nextSeq(db, key)), s.invoice.padding);
    const table = kind === "invoice" ? "invoices" : "payments";
    const col = kind === "invoice" ? "invoice_no" : "receipt_no";
    // Guard against collisions if the prefix/counter was changed manually.
    if (!(await db.prepare(`SELECT 1 FROM ${table} WHERE ${col} = ?`).get(no))) return no;
  }
}

export function coreRoutes(ctx: Ctx) {
  const r = Router();

  // ======================= PATIENTS =======================
  const patientSchema = z.object({
    name: z.string().trim().min(2, "Enter the patient's name").max(120),
    phone: optStr(20).refine((v) => !v || /^[+\d][\d\s-]{6,18}$/.test(v), "Enter a valid phone number"),
    email: optStr(120).refine((v) => !v || z.string().email().safeParse(v).success, "Enter a valid email"),
    gender: optStr(20),
    dateOfBirth: z.union([dateStr, z.literal(""), z.null()]).optional().transform((v) => v || null),
    address: optStr(400),
    emergencyContact: optStr(200),
    adminNotes: optStr(1000),
    consentRecorded: z.boolean().optional(),
  });

  const patientRow = (p: Record<string, unknown>) => ({
    id: p.id, patientCode: p.patient_code, name: p.name, phone: p.phone, email: p.email, gender: p.gender, dateOfBirth: p.date_of_birth,
    address: p.address, emergencyContact: p.emergency_contact, adminNotes: p.admin_notes, consentRecordedAt: p.consent_recorded_at,
    anonymisedAt: p.anonymised_at, createdAt: p.created_at, updatedAt: p.updated_at,
  });

  r.get("/patients", requirePerm("patients.read"), async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    const limit = Math.min(Number(req.query.limit) || 50, 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const like = `%${q.replace(/[%_]/g, "")}%`;
    const digits = q.replace(/\D/g, "");
    const digitLike = digits.length >= 4 ? `%${digits}%` : like;
    const where = q
      ? "WHERE p.name LIKE @like OR p.phone LIKE @like OR regexp_replace(COALESCE(p.phone, ''), '[^0-9]', '', 'g') LIKE @digitLike OR p.patient_code LIKE @like OR p.email LIKE @like"
      : "";
    const [rows, countRow] = await Promise.all([
      ctx.db
        .prepare(
          `SELECT page.*, totals.outstanding, totals.last_invoice
           FROM (
             SELECT p.* FROM patients p ${where}
             ORDER BY p.updated_at DESC, p.id DESC LIMIT @limit OFFSET @offset
           ) page
           CROSS JOIN LATERAL (
             SELECT COALESCE(SUM(i.total - i.paid) FILTER (WHERE i.status IN ('unpaid', 'partial')), 0) AS outstanding,
                    MAX(i.invoice_date) FILTER (WHERE i.status != 'void') AS last_invoice
             FROM invoices i WHERE i.patient_id = page.id
           ) totals
           ORDER BY page.updated_at DESC, page.id DESC`,
        )
        .all({ like, digitLike, limit, offset }) as Promise<Record<string, unknown>[]>,
      ctx.db.prepare(`SELECT COUNT(*) c FROM patients p ${where}`).get(q ? { like, digitLike } : {}) as Promise<{ c: number }>,
    ]);
    const total = Number(countRow.c);
    res.json({ total, items: rows.map((p) => ({ ...patientRow(p), outstanding: Number(p.outstanding ?? 0), lastInvoice: p.last_invoice ?? null })) });
  });

  r.get("/patients/:id", requirePerm("patients.read"), async (req, res) => {
    const pid = id(req);
    const [p, invoices, payments, appointments, totals] = await Promise.all([
      ctx.db.prepare("SELECT * FROM patients WHERE id = ?").get(pid) as Promise<Record<string, unknown> | undefined>,
      ctx.db.prepare("SELECT id, invoice_no, invoice_date, total, paid, status FROM invoices WHERE patient_id = ? ORDER BY invoice_date DESC, id DESC").all(pid),
      ctx.db
        .prepare("SELECT pay.id, pay.receipt_no, pay.amount, pay.method, pay.paid_on, i.invoice_no FROM payments pay JOIN invoices i ON i.id = pay.invoice_id WHERE i.patient_id = ? ORDER BY pay.paid_on DESC, pay.id DESC")
        .all(pid),
      ctx.db.prepare("SELECT * FROM appointments WHERE patient_id = ? ORDER BY date DESC, time DESC").all(pid),
      ctx.db
        .prepare(
          `SELECT COALESCE(SUM(total),0) billed, COALESCE(SUM(paid),0) paid,
                  COALESCE(SUM(CASE WHEN status IN ('unpaid','partial') THEN total - paid ELSE 0 END), 0) outstanding
           FROM invoices WHERE patient_id = ? AND status != 'void'`,
        )
        .get(pid) as Promise<{ billed: number; paid: number; outstanding: number }>,
    ]);
    if (!p) throw new HttpError(404, "Patient not found");
    res.json({
      patient: patientRow(p),
      invoices,
      payments,
      appointments,
      totals: {
        billed: Number(totals.billed ?? 0),
        paid: Number(totals.paid ?? 0),
        outstanding: Number(totals.outstanding ?? 0),
      },
    });
  });

  r.post("/patients", requirePerm("patients.write"), async (req, res) => {
    const d = patientSchema.parse(req.body);
    const created = (await ctx.db.transaction(async () => {
      const code = `NPC-P-${String((await nextSeq(ctx.db, "seq:patient"))).padStart(5, "0")}`;
      const info = (await ctx.db
        .prepare(
          `INSERT INTO patients (patient_code, name, phone, email, gender, date_of_birth, address, emergency_contact, admin_notes, consent_recorded_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(code, d.name, d.phone, d.email, d.gender, d.dateOfBirth, d.address, d.emergencyContact, d.adminNotes, d.consentRecorded ? nowIso() : null));
      return { id: Number(info.lastInsertRowid), code };
    })());
    (await audit(ctx.db, req.user!, "patient.create", "patient", created.id, { code: created.code }));
    res.status(201).json(created);
  });

  r.put("/patients/:id", requirePerm("patients.write"), async (req, res) => {
    const pid = id(req);
    const d = patientSchema.parse(req.body);
    const cur = (await ctx.db.prepare("SELECT consent_recorded_at, anonymised_at FROM patients WHERE id = ?").get(pid)) as { consent_recorded_at: string | null; anonymised_at: string | null } | undefined;
    if (!cur) throw new HttpError(404, "Patient not found");
    if (cur.anonymised_at) throw new HttpError(409, "This patient record has been anonymised and cannot be edited");
    (await ctx.db
      .prepare(
        `UPDATE patients SET name=?, phone=?, email=?, gender=?, date_of_birth=?, address=?, emergency_contact=?, admin_notes=?,
         consent_recorded_at=?, updated_at=? WHERE id=?`,
      )
      .run(d.name, d.phone, d.email, d.gender, d.dateOfBirth, d.address, d.emergencyContact, d.adminNotes,
        d.consentRecorded ? cur.consent_recorded_at ?? nowIso() : null, nowIso(), pid));
    (await audit(ctx.db, req.user!, "patient.update", "patient", pid));
    res.json({ ok: true });
  });

  /** Data-subject access: export everything held about one patient. */
  r.get("/patients/:id/export", requirePerm("patients.delete"), async (req, res) => {
    const pid = id(req);
    const patient = (await ctx.db.prepare("SELECT * FROM patients WHERE id = ?").get(pid));
    if (!patient) throw new HttpError(404, "Patient not found");
    const data = {
      exportedAt: nowIso(),
      patient,
      appointments: (await ctx.db.prepare("SELECT * FROM appointments WHERE patient_id = ?").all(pid)),
      invoices: (await ctx.db.prepare("SELECT * FROM invoices WHERE patient_id = ?").all(pid)),
      invoiceItems: (await ctx.db.prepare("SELECT ii.* FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id WHERE i.patient_id = ?").all(pid)),
      payments: (await ctx.db.prepare("SELECT p.* FROM payments p JOIN invoices i ON i.id = p.invoice_id WHERE i.patient_id = ?").all(pid)),
      clinicalNotes: (await ctx.db.prepare("SELECT * FROM clinical_notes WHERE patient_id = ?").all(pid)),
    };
    (await audit(ctx.db, req.user!, "patient.export", "patient", pid));
    res.setHeader("Content-Disposition", `attachment; filename="patient-${pid}-export.json"`);
    res.json(data);
  });

  /**
   * Deletion workflow. Patients with no invoices are deleted outright.
   * Patients with financial records are anonymised: identifying details and
   * clinical notes are erased, while invoices are kept for statutory accounts.
   */
  r.delete("/patients/:id", requirePerm("patients.delete"), async (req, res) => {
    const pid = id(req);
    const reason = z.object({ reason: z.string().trim().min(5, "Record the reason for deletion") }).parse(req.body).reason;
    const p = (await ctx.db.prepare("SELECT patient_code FROM patients WHERE id = ?").get(pid)) as { patient_code: string } | undefined;
    if (!p) throw new HttpError(404, "Patient not found");
    const hasInvoices = !!(await ctx.db.prepare("SELECT 1 FROM invoices WHERE patient_id = ? LIMIT 1").get(pid));
    (await ctx.db.transaction(async () => {
      if (hasInvoices) {
        (await ctx.db.prepare("DELETE FROM clinical_notes WHERE patient_id = ?").run(pid));
        (await ctx.db.prepare("UPDATE appointments SET notes = NULL WHERE patient_id = ?").run(pid));
        (await ctx.db
          .prepare(
            `UPDATE patients SET name = ?, phone = NULL, email = NULL, gender = NULL, date_of_birth = NULL, address = NULL,
             emergency_contact = NULL, admin_notes = NULL, anonymised_at = ?, updated_at = ? WHERE id = ?`,
          )
          .run(`Anonymised patient ${p.patient_code}`, nowIso(), nowIso(), pid));
      } else {
        (await ctx.db.prepare("DELETE FROM patients WHERE id = ?").run(pid));
      }
    })());
    (await audit(ctx.db, req.user!, hasInvoices ? "patient.anonymise" : "patient.delete", "patient", pid, { code: p.patient_code, reason }));
    res.json({ ok: true, mode: hasInvoices ? "anonymised" : "deleted" });
  });

  // ---- clinical notes (restricted) ----
  r.get("/patients/:id/notes", requirePerm("clinical.read"), async (req, res) => {
    const pid = id(req);
    const notes = (await ctx.db
      .prepare("SELECT n.id, n.note, n.created_at, u.display_name AS author FROM clinical_notes n LEFT JOIN users u ON u.id = n.author_id WHERE patient_id = ? ORDER BY n.created_at DESC")
      .all(pid));
    (await audit(ctx.db, req.user!, "clinical.view", "patient", pid));
    res.json(notes);
  });
  r.post("/patients/:id/notes", requirePerm("clinical.write"), async (req, res) => {
    const pid = id(req);
    const { note } = z.object({ note: z.string().trim().min(1).max(5000) }).parse(req.body);
    const info = (await ctx.db.prepare("INSERT INTO clinical_notes (patient_id, author_id, note) VALUES (?, ?, ?)").run(pid, req.user!.id, note));
    (await audit(ctx.db, req.user!, "clinical.create", "patient", pid));
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  // ======================= SERVICES CATALOGUE =======================
  r.get("/services", requirePerm("invoices.read"), async (_req, res) => {
    res.json((await ctx.db.prepare("SELECT * FROM services ORDER BY active DESC, name").all()));
  });
  const serviceSchema = z.object({ name: z.string().trim().min(2).max(120), defaultPrice: z.number().int().min(0), taxable: z.boolean(), active: z.boolean() });
  r.post("/services", requirePerm("settings.write"), async (req, res) => {
    const d = serviceSchema.parse(req.body);
    const info = (await ctx.db.prepare("INSERT INTO services (name, default_price, taxable, active) VALUES (?, ?, ?, ?)").run(d.name, d.defaultPrice, d.taxable ? 1 : 0, d.active ? 1 : 0));
    (await audit(ctx.db, req.user!, "service.create", "service", Number(info.lastInsertRowid), d));
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });
  r.put("/services/:id", requirePerm("settings.write"), async (req, res) => {
    const d = serviceSchema.parse(req.body);
    (await ctx.db.prepare("UPDATE services SET name=?, default_price=?, taxable=?, active=? WHERE id=?").run(d.name, d.defaultPrice, d.taxable ? 1 : 0, d.active ? 1 : 0, id(req)));
    (await audit(ctx.db, req.user!, "service.update", "service", id(req), d));
    res.json({ ok: true });
  });

  // ======================= INVOICES =======================
  const itemSchema = z.object({
    serviceId: z.number().int().positive().nullable().optional(),
    description: z.string().trim().min(1, "Describe the service").max(200),
    quantity: z.number().int().min(1).max(1000),
    unitPrice: z.number().int().min(0),
    discount: z.number().int().min(0),
    taxRateBp: z.number().int().min(0).max(5000),
  });
  const invoiceCreateSchema = z.object({
    patientId: z.number().int().positive().optional(),
    newPatient: patientSchema.optional(),
    invoiceDate: dateStr,
    items: z.array(itemSchema).min(1, "Add at least one service").max(50),
    notes: optStr(1000),
    payment: z
      .object({ amount: z.number().int().positive(), method: z.string().min(1).max(40), reference: optStr(80), paidOn: dateStr })
      .optional()
      .nullable(),
  });
  const invoiceUpdateSchema = z.object({
    patientId: z.number().int().positive(),
    invoiceDate: dateStr,
    items: z.array(itemSchema).min(1, "Add at least one service").max(50),
    notes: optStr(1000),
  });

  async function computeItems(items: z.infer<typeof itemSchema>[]) {
    const taxOn = (await getSettings(ctx.db)).tax.enabled;
    // When tax is disabled globally, force all tax rates to 0.
    return calcInvoice(items.map((i) => ({ ...i, serviceId: i.serviceId ?? null, taxRateBp: taxOn ? i.taxRateBp : 0 })));
  }

  async function writeItems(invoiceId: number, lines: Awaited<ReturnType<typeof computeItems>>["lines"]) {
    (await ctx.db.prepare("DELETE FROM invoice_items WHERE invoice_id = ?").run(invoiceId));
    const ins = ctx.db.prepare(
      "INSERT INTO invoice_items (invoice_id, position, service_id, description, quantity, unit_price, discount, tax_rate_bp, tax, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    for (const [i, l] of lines.entries()) await ins.run(invoiceId, i, l.serviceId ?? null, l.description, l.quantity, l.unitPrice, l.discount, l.taxRateBp, l.tax, l.total);
  }

  async function refreshInvoiceTotals(invoiceId: number) {
    const inv = (await ctx.db.prepare("SELECT total, status FROM invoices WHERE id = ?").get(invoiceId)) as { total: number; status: string };
    const paid = ((await ctx.db.prepare("SELECT COALESCE(SUM(amount),0) s FROM payments WHERE invoice_id = ?").get(invoiceId)) as { s: number }).s;
    (await ctx.db.prepare("UPDATE invoices SET paid = ?, status = ?, updated_at = ? WHERE id = ?").run(paid, paymentStatus(inv.total, paid, inv.status === "void"), nowIso(), invoiceId));
  }

  async function addPayment(invoiceId: number, p: { amount: number; method: string; reference: string | null; paidOn: string }, userId: number) {
    const inv = (await ctx.db.prepare("SELECT total, paid, status FROM invoices WHERE id = ?").get(invoiceId)) as { total: number; paid: number; status: string } | undefined;
    if (!inv) throw new HttpError(404, "Invoice not found");
    if (inv.status === "void") throw new HttpError(409, "Cannot record a payment on a void invoice");
    if (!(await getSettings(ctx.db)).paymentMethods.includes(p.method)) throw new HttpError(400, "Choose a configured payment method");
    if (p.amount > inv.total - inv.paid) throw new HttpError(400, "Payment is more than the outstanding balance");
    const receiptNo = (await nextDocNumber(ctx.db, "receipt", p.paidOn));
    const info = (await ctx.db
      .prepare("INSERT INTO payments (receipt_no, invoice_id, amount, method, reference, paid_on, received_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(receiptNo, invoiceId, p.amount, p.method, p.reference, p.paidOn, userId));
    (await refreshInvoiceTotals(invoiceId));
    return { id: Number(info.lastInsertRowid), receiptNo };
  }

  r.get("/invoices", requirePerm("invoices.read"), async (req, res) => {
    const q = String(req.query.q ?? "").trim();
    const status = String(req.query.status ?? "");
    const from = String(req.query.from ?? "");
    const to = String(req.query.to ?? "");
    const conds: string[] = [];
    const params: Record<string, unknown> = { limit: Math.min(Number(req.query.limit) || 50, 500), offset: Math.max(Number(req.query.offset) || 0, 0) };
    if (q) {
      conds.push("(i.invoice_no LIKE @q OR p.name LIKE @q OR p.patient_code LIKE @q OR p.phone LIKE @q)");
      params.q = `%${q.replace(/[%_]/g, "")}%`;
    }
    if (["unpaid", "partial", "paid", "void"].includes(status)) {
      conds.push("i.status = @status");
      params.status = status;
    } else if (status === "outstanding") conds.push("i.status IN ('unpaid','partial')");
    if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      conds.push("i.invoice_date >= @from");
      params.from = from;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      conds.push("i.invoice_date <= @to");
      params.to = to;
    }
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const { limit: _l, offset: _o, ...countParams } = params;
    void _l;
    void _o;
    const [rawItems, summary] = await Promise.all([
      ctx.db
        .prepare(
          `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid,
                  CASE WHEN i.status = 'void' THEN 0 ELSE GREATEST(0, i.total - i.paid) END AS balance,
                  i.status, p.name AS patient_name, p.patient_code, p.id AS patient_id
           FROM invoices i JOIN patients p ON p.id = i.patient_id ${where} ORDER BY i.invoice_date DESC, i.id DESC LIMIT @limit OFFSET @offset`,
        )
        .all(params) as Promise<Record<string, unknown>[]>,
      ctx.db
        .prepare(
          `SELECT COUNT(*) c, COALESCE(SUM(CASE WHEN i.status IN ('unpaid','partial') THEN i.total - i.paid ELSE 0 END), 0) outstanding_total
           FROM invoices i JOIN patients p ON p.id = i.patient_id ${where}`,
        )
        .get(countParams) as Promise<{ c: number; outstanding_total: number }>,
    ]);
    const items = rawItems.map((r) => ({
      ...r,
      total: Number(r.total ?? 0),
      paid: Number(r.paid ?? 0),
      balance: Number(r.balance ?? 0),
    }));
    res.json({ total: Number(summary.c ?? 0), outstandingTotal: Number(summary.outstanding_total ?? 0), items });
  });

  r.get("/invoices/:id", requirePerm("invoices.read"), async (req, res) => {
    const invId = id(req);
    const [inv, items, payments] = await Promise.all([
      ctx.db
        .prepare(
          `SELECT i.*, p.name AS patient_name, p.patient_code, p.phone AS patient_phone, p.address AS patient_address, p.email AS patient_email,
                  u.display_name AS created_by_name
           FROM invoices i JOIN patients p ON p.id = i.patient_id LEFT JOIN users u ON u.id = i.created_by WHERE i.id = ?`,
        )
        .get(invId),
      ctx.db.prepare("SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY position").all(invId),
      ctx.db
        .prepare("SELECT pay.*, u.display_name AS received_by_name FROM payments pay LEFT JOIN users u ON u.id = pay.received_by WHERE invoice_id = ? ORDER BY paid_on, pay.id")
        .all(invId),
    ]);
    if (!inv) throw new HttpError(404, "Invoice not found");
    res.json({ invoice: inv, items, payments });
  });

  r.post("/invoices", requirePerm("invoices.write"), async (req, res) => {
    const d = invoiceCreateSchema.parse(req.body);
    if (d.payment && !can(req.user!.role, "payments.write")) throw new HttpError(403, "You don't have permission to record payments");
    if (!d.patientId && !d.newPatient) throw new HttpError(400, "Choose a patient or enter a new patient's name");
    if (!d.patientId && d.newPatient && !can(req.user!.role, "patients.write")) {
      throw new HttpError(403, "You don't have permission to register new patients");
    }

    if (d.patientId) {
      const patient = (await ctx.db.prepare("SELECT anonymised_at FROM patients WHERE id = ?").get(d.patientId)) as { anonymised_at: string | null } | undefined;
      if (!patient) throw new HttpError(400, "Choose a patient");
      if (patient.anonymised_at) throw new HttpError(409, "Cannot bill an anonymised patient record");
    }

    const t = (await computeItems(d.items));
    const out = (await ctx.db.transaction(async () => {
      let resolvedPatientId = d.patientId!;
      let createdPatientCode: string | null = null;
      if (!resolvedPatientId && d.newPatient) {
        const np = d.newPatient;
        const code = `NPC-P-${String((await nextSeq(ctx.db, "seq:patient"))).padStart(5, "0")}`;
        const pInfo = (await ctx.db
          .prepare(
            `INSERT INTO patients (patient_code, name, phone, email, gender, date_of_birth, address, emergency_contact, admin_notes, consent_recorded_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(code, np.name, np.phone, np.email, np.gender, np.dateOfBirth, np.address, np.emergencyContact, np.adminNotes, np.consentRecorded !== false ? nowIso() : null));
        resolvedPatientId = Number(pInfo.lastInsertRowid);
        createdPatientCode = code;
      }

      const invoiceNo = (await nextDocNumber(ctx.db, "invoice", d.invoiceDate));
      const info = (await ctx.db
        .prepare(
          `INSERT INTO invoices (invoice_no, patient_id, invoice_date, subtotal, discount_total, tax_total, total, paid, status, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        )
        .run(invoiceNo, resolvedPatientId, d.invoiceDate, t.subtotal, t.discountTotal, t.taxTotal, t.total, paymentStatus(t.total, 0), d.notes, req.user!.id));
      const invoiceId = Number(info.lastInsertRowid);
      (await writeItems(invoiceId, t.lines));
      let receipt: { id: number; receiptNo: string } | null = null;
      if (d.payment) receipt = (await addPayment(invoiceId, { ...d.payment, reference: d.payment.reference ?? null }, req.user!.id));
      (await ctx.db.prepare("UPDATE patients SET updated_at = ? WHERE id = ?").run(nowIso(), resolvedPatientId));
      return { id: invoiceId, invoiceNo, patientId: resolvedPatientId, createdPatientCode, receipt };
    })());
    if (out.createdPatientCode) {
      (await audit(ctx.db, req.user!, "patient.create", "patient", out.patientId, { code: out.createdPatientCode, via: "invoice" }));
    }
    (await audit(ctx.db, req.user!, "invoice.create", "invoice", out.id, { invoiceNo: out.invoiceNo, total: t.total }));
    res.status(201).json(out);
  });

  /** Editing is allowed only before any payment is recorded; afterwards void and re-issue. */
  r.put("/invoices/:id", requirePerm("invoices.write"), async (req, res) => {
    const iid = id(req);
    const d = invoiceUpdateSchema.parse(req.body);
    const cur = (await ctx.db.prepare("SELECT status, paid, invoice_no FROM invoices WHERE id = ?").get(iid)) as { status: string; paid: number; invoice_no: string } | undefined;
    if (!cur) throw new HttpError(404, "Invoice not found");
    if (cur.status === "void") throw new HttpError(409, "Void invoices cannot be edited");
    if (cur.paid > 0) throw new HttpError(409, "This invoice has payments. Void it and create a new one instead.");
    const signed = (await ctx.db.prepare("SELECT 1 FROM document_signatures WHERE doc_type = 'invoice' AND doc_id = ? LIMIT 1").get(iid));
    if (signed) throw new HttpError(409, "This invoice has been signed and locked against silent modification. Void and re-issue if needed.");
    const t = (await computeItems(d.items));
    (await ctx.db.transaction(async () => {
      (await ctx.db
        .prepare("UPDATE invoices SET patient_id=?, invoice_date=?, subtotal=?, discount_total=?, tax_total=?, total=?, status=?, notes=?, updated_at=? WHERE id=?")
        .run(d.patientId, d.invoiceDate, t.subtotal, t.discountTotal, t.taxTotal, t.total, paymentStatus(t.total, 0), d.notes, nowIso(), iid));
      (await writeItems(iid, t.lines));
    })());
    (await audit(ctx.db, req.user!, "invoice.update", "invoice", iid, { invoiceNo: cur.invoice_no, total: t.total }));
    res.json({ ok: true });
  });

  r.post("/invoices/:id/void", requirePerm("invoices.void"), async (req, res) => {
    const iid = id(req);
    const { reason } = z.object({ reason: z.string().trim().min(5, "Give a reason (at least 5 characters)").max(300) }).parse(req.body);
    const cur = (await ctx.db.prepare("SELECT status, invoice_no FROM invoices WHERE id = ?").get(iid)) as { status: string; invoice_no: string } | undefined;
    if (!cur) throw new HttpError(404, "Invoice not found");
    if (cur.status === "void") throw new HttpError(409, "Invoice is already void");
    (await ctx.db.prepare("UPDATE invoices SET status='void', void_reason=?, updated_at=? WHERE id=?").run(reason, nowIso(), iid));
    (await audit(ctx.db, req.user!, "invoice.void", "invoice", iid, { invoiceNo: cur.invoice_no, reason }));
    res.json({ ok: true });
  });

  r.post("/invoices/:id/payments", requirePerm("payments.write"), async (req, res) => {
    const iid = id(req);
    const p = z.object({ amount: z.number().int().positive("Enter an amount"), method: z.string().min(1).max(40), reference: optStr(80), paidOn: dateStr }).parse(req.body);
    const out = (await ctx.db.transaction(async () => (await addPayment(iid, p, req.user!.id)))());
    (await audit(ctx.db, req.user!, "payment.create", "invoice", iid, { receiptNo: out.receiptNo, amount: p.amount, method: p.method }));
    res.status(201).json(out);
  });

  /** Removing a payment (admin only) — e.g. a mistaken entry. Logged in the audit trail. */
  r.delete("/payments/:id", requirePerm("invoices.void"), async (req, res) => {
    const pid = id(req);
    const { reason } = z.object({ reason: z.string().trim().min(5, "Give a reason (at least 5 characters)") }).parse(req.body);
    const pay = (await ctx.db.prepare("SELECT invoice_id, receipt_no, amount FROM payments WHERE id = ?").get(pid)) as { invoice_id: number; receipt_no: string; amount: number } | undefined;
    if (!pay) throw new HttpError(404, "Payment not found");
    (await ctx.db.transaction(async () => {
      (await ctx.db.prepare("DELETE FROM payments WHERE id = ?").run(pid));
      (await refreshInvoiceTotals(pay.invoice_id));
    })());
    (await audit(ctx.db, req.user!, "payment.delete", "payment", pid, { ...pay, reason }));
    res.json({ ok: true });
  });

  r.get("/payments/:id", requirePerm("invoices.read"), async (req, res) => {
    const pay = (await ctx.db
      .prepare(
        `SELECT pay.*, i.invoice_no, i.total AS invoice_total, i.paid AS invoice_paid, i.invoice_date, p.name AS patient_name, p.patient_code, p.phone AS patient_phone,
                u.display_name AS received_by_name
         FROM payments pay JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id LEFT JOIN users u ON u.id = pay.received_by WHERE pay.id = ?`,
      )
      .get(id(req)));
    if (!pay) throw new HttpError(404, "Payment not found");
    res.json(pay);
  });

  // ======================= APPOINTMENTS =======================
  const apptSchema = z.object({
    patientId: z.number().int().positive(),
    visitType: z.enum(["clinic", "home"]),
    date: dateStr,
    time: z.string().regex(/^\d{2}:\d{2}$/, "Use a valid time"),
    physiotherapist: optStr(80),
    status: z.enum(["requested", "confirmed", "completed", "cancelled", "no_show"]),
    notes: optStr(1000),
  });

  r.get("/appointments", requirePerm("appointments.read"), async (req, res) => {
    await maybeSyncInquiriesThrottled(ctx, 20_000);
    const from = String(req.query.from ?? today());
    const to = String(req.query.to ?? "9999-12-31");
    const status = String(req.query.status ?? "");
    const rows = await ctx.db
      .prepare(
        `SELECT a.*, p.name AS patient_name, p.patient_code, p.phone AS patient_phone FROM appointments a JOIN patients p ON p.id = a.patient_id
         WHERE a.date BETWEEN ? AND ? ${status ? "AND a.status = ?" : ""} ORDER BY a.date, a.time LIMIT 500`,
      )
      .all(...(status ? [from, to, status] : [from, to]));
    res.json(rows);
  });

  r.post("/appointments", requirePerm("appointments.write"), async (req, res) => {
    const d = apptSchema.parse(req.body);
    const clash = await ctx.db
      .prepare("SELECT 1 FROM appointments WHERE date = ? AND time = ? AND status IN ('requested','confirmed') AND COALESCE(physiotherapist,'') = COALESCE(?, '')")
      .get(d.date, d.time, d.physiotherapist);
    if (clash && !req.query.force) throw new HttpError(409, "Another appointment is already booked at this time for the same physiotherapist");
    const info = await ctx.db
      .prepare("INSERT INTO appointments (patient_id, visit_type, date, time, physiotherapist, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(d.patientId, d.visitType, d.date, d.time, d.physiotherapist, d.status, d.notes);
    await audit(ctx.db, req.user!, "appointment.create", "appointment", Number(info.lastInsertRowid));
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  r.put("/appointments/:id", requirePerm("appointments.write"), async (req, res) => {
    const d = apptSchema.parse(req.body);
    const aid = id(req);
    const existing = (await ctx.db
      .prepare("SELECT status, website_reference FROM appointments WHERE id = ?")
      .get(aid)) as { status: string; website_reference: string | null } | undefined;
    if (!existing) throw new HttpError(404, "Appointment not found");

    await ctx.db
      .prepare("UPDATE appointments SET patient_id=?, visit_type=?, date=?, time=?, physiotherapist=?, status=?, notes=?, updated_at=? WHERE id=?")
      .run(d.patientId, d.visitType, d.date, d.time, d.physiotherapist, d.status, d.notes, nowIso(), aid);
    await audit(ctx.db, req.user!, "appointment.update", "appointment", aid, { status: d.status });

    if (existing.website_reference && d.status !== existing.status) {
      const decisionMap: Record<string, "confirm" | "complete" | "cancel"> = {
        confirmed: "confirm",
        completed: "complete",
        cancelled: "cancel",
      };
      const decision = decisionMap[d.status];
      if (decision) {
        await decideWebsiteInquiry(ctx, req.user!, {
          reference: existing.website_reference,
          decision,
          date: d.date,
          time: d.time,
        }).catch(() => null);
      }
    }
    res.json({ ok: true });
  });

  r.delete("/appointments/:id", requirePerm("appointments.write"), async (req, res) => {
    const aid = id(req);
    (await ctx.db.prepare("DELETE FROM appointments WHERE id = ?").run(aid));
    (await audit(ctx.db, req.user!, "appointment.delete", "appointment", aid));
    res.json({ ok: true });
  });

  return r;
}

export { BillingError };
