import { Router } from "express";
import { can } from "../../shared/types";
import { requirePerm } from "../auth";
import type { Ctx } from "../context";
import { today } from "../db";
import { listLocalInquiries, maybeSyncInquiriesThrottled } from "../inquiry-sync";

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function reportRoutes(ctx: Ctx) {
  const r = Router();

  r.get("/dashboard", async (req, res) => {
    const db = ctx.db;
    const t = today();
    const monthStart = t.slice(0, 8) + "01";
    const financial = can(req.user!.role, "dashboard.financial");
    const canReadInquiries = can(req.user!.role, "inquiries.read");
    if (canReadInquiries) {
      await maybeSyncInquiriesThrottled(ctx, 20_000);
    }
    const one = async <T>(sql: string, ...p: unknown[]) => (await db.prepare(sql).get(...p)) as T;

    if (!financial) {
      const [totPat, upcomingAppointments, recentInvoices, todayAppt, pendingInq] = await Promise.all([
        one<{ c: number }>("SELECT COUNT(*) c FROM patients WHERE anonymised_at IS NULL"),
        db
          .prepare(
            `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, a.website_reference, p.name AS patient_name, p.id AS patient_id
             FROM appointments a JOIN patients p ON p.id = a.patient_id
             WHERE a.date >= ? AND a.status IN ('requested','confirmed') ORDER BY a.date, a.time LIMIT 8`,
          )
          .all(t),
        db
          .prepare(
            `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid, i.status, p.name AS patient_name
             FROM invoices i JOIN patients p ON p.id = i.patient_id ORDER BY i.id DESC LIMIT 8`,
          )
          .all(),
        one<{ c: number }>("SELECT COUNT(*) c FROM appointments WHERE date = ? AND status IN ('requested','confirmed','completed')", t),
        canReadInquiries ? listLocalInquiries(db, { status: "pending", limit: 5 }) : Promise.resolve({ items: [], total: 0 }),
      ]);
      return void res.json({
        financial: false,
        totalPatients: totPat.c,
        upcomingAppointments,
        recentInvoices,
        todayAppointments: todayAppt.c,
        pendingWebsiteInquiries: pendingInq.items,
        pendingWebsiteCount: pendingInq.total,
      });
    }

    const [y, m] = t.split("-").map(Number);
    const monthKeys: string[] = [];
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      monthKeys.push(d.toISOString().slice(0, 7));
    }
    const trendStart = `${monthKeys[0]}-01`;
    const trendEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);

    const [
      totPat,
      upcomingAppointments,
      recentInvoices,
      todayAppt,
      payAgg,
      invAgg,
      collectedByMonth,
      billedByMonth,
      recentPayments,
      methods,
      pendingInq,
    ] = await Promise.all([
      one<{ c: number }>("SELECT COUNT(*) c FROM patients WHERE anonymised_at IS NULL"),
      db
        .prepare(
          `SELECT a.id, a.date, a.time, a.visit_type, a.status, a.physiotherapist, a.website_reference, p.name AS patient_name, p.id AS patient_id
           FROM appointments a JOIN patients p ON p.id = a.patient_id
           WHERE a.date >= ? AND a.status IN ('requested','confirmed') ORDER BY a.date, a.time LIMIT 8`,
        )
        .all(t),
      db
        .prepare(
          `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid, i.status, p.name AS patient_name
           FROM invoices i JOIN patients p ON p.id = i.patient_id ORDER BY i.id DESC LIMIT 8`,
        )
        .all(),
      one<{ c: number }>("SELECT COUNT(*) c FROM appointments WHERE date = ? AND status IN ('requested','confirmed','completed')", t),
      one<{ today_c: number; month_c: number }>(
        `SELECT COALESCE(SUM(CASE WHEN paid_on = ? THEN amount ELSE 0 END), 0) AS today_c,
                COALESCE(SUM(amount), 0) AS month_c
         FROM payments WHERE paid_on BETWEEN ? AND ?`,
        t,
        monthStart,
        t,
      ),
      one<{ today_b: number; month_b: number; out_s: number; out_c: number }>(
        `SELECT COALESCE(SUM(CASE WHEN status != 'void' AND invoice_date = ? THEN total ELSE 0 END), 0) AS today_b,
                COALESCE(SUM(CASE WHEN status != 'void' AND invoice_date BETWEEN ? AND ? THEN total ELSE 0 END), 0) AS month_b,
                COALESCE(SUM(CASE WHEN status IN ('unpaid','partial') THEN total - paid ELSE 0 END), 0) AS out_s,
                COUNT(CASE WHEN status IN ('unpaid','partial') THEN 1 END) AS out_c
         FROM invoices`,
        t,
        monthStart,
        t,
      ),
      db
        .prepare(
          "SELECT substring(paid_on, 1, 7) AS m, COALESCE(SUM(amount), 0) AS s FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY m",
        )
        .all(trendStart, trendEnd) as Promise<{ m: string; s: number }[]>,
      db
        .prepare(
          "SELECT substring(invoice_date, 1, 7) AS m, COALESCE(SUM(total), 0) AS s FROM invoices WHERE status != 'void' AND invoice_date BETWEEN ? AND ? GROUP BY m",
        )
        .all(trendStart, trendEnd) as Promise<{ m: string; s: number }[]>,
      db
        .prepare(
          `SELECT pay.id, pay.receipt_no, pay.amount, pay.method, pay.paid_on, p.name AS patient_name, i.id AS invoice_id
           FROM payments pay JOIN invoices i ON i.id = pay.invoice_id JOIN patients p ON p.id = i.patient_id ORDER BY pay.id DESC LIMIT 8`,
        )
        .all(),
      db
        .prepare(
          "SELECT method, COALESCE(SUM(amount),0) total, COUNT(*) count FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY method ORDER BY total DESC",
        )
        .all(monthStart, t),
      canReadInquiries ? listLocalInquiries(db, { status: "pending", limit: 5 }) : Promise.resolve({ items: [], total: 0 }),
    ]);

    const cMap = new Map(collectedByMonth.map((r) => [r.m, Number(r.s ?? 0)]));
    const bMap = new Map(billedByMonth.map((r) => [r.m, Number(r.s ?? 0)]));
    const months = monthKeys.map((key) => ({
      month: key,
      collected: cMap.get(key) ?? 0,
      billed: bMap.get(key) ?? 0,
    }));

    res.json({
      financial: true,
      totalPatients: totPat.c,
      upcomingAppointments,
      recentInvoices,
      todayAppointments: todayAppt.c,
      todayCollected: Number(payAgg.today_c ?? 0),
      todayBilled: Number(invAgg.today_b ?? 0),
      monthCollected: Number(payAgg.month_c ?? 0),
      monthBilled: Number(invAgg.month_b ?? 0),
      outstanding: { s: Number(invAgg.out_s ?? 0), c: Number(invAgg.out_c ?? 0) },
      recentPayments,
      trend: months,
      methods,
      pendingWebsiteInquiries: pendingInq.items,
      pendingWebsiteCount: pendingInq.total,
    });
  });

  // -------- reports (admin) --------
  r.use("/reports", requirePerm("reports.read"));

  function range(q: Record<string, unknown>) {
    const to = isDate(q.to) ? q.to : today();
    const from = isDate(q.from) ? q.from : addDays(to, -29);
    return { from, to };
  }

  r.get("/reports/revenue", async (req, res) => {
    const { from, to } = range(req.query);
    const group = req.query.group === "month" ? "month" : req.query.group === "week" ? "week" : "day";
    // Postgres to_char formats (ISO weeks for weekly grouping)
    const fmt = group === "month" ? "YYYY-MM" : group === "week" ? 'IYYY-"W"IW' : "YYYY-MM-DD";
    const [collected, billed] = await Promise.all([
      ctx.db
        .prepare(`SELECT to_char(paid_on::date, '${fmt}') period, SUM(amount) collected, COUNT(*) payments FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY period`)
        .all(from, to) as Promise<{ period: string; collected: number; payments: number }[]>,
      ctx.db
        .prepare(
          `SELECT to_char(invoice_date::date, '${fmt}') period, SUM(total) billed, SUM(discount_total) discounts, SUM(tax_total) tax, COUNT(*) invoices
           FROM invoices WHERE status != 'void' AND invoice_date BETWEEN ? AND ? GROUP BY period`,
        )
        .all(from, to) as Promise<{ period: string; billed: number; discounts: number; tax: number; invoices: number }[]>,
    ]);
    const map = new Map<string, Record<string, number | string>>();
    for (const b of billed) map.set(b.period, { period: b.period, billed: b.billed, discounts: b.discounts, tax: b.tax, invoices: b.invoices, collected: 0, payments: 0 });
    for (const c of collected) {
      const row = map.get(c.period) ?? { period: c.period, billed: 0, discounts: 0, tax: 0, invoices: 0 };
      map.set(c.period, { ...row, collected: c.collected, payments: c.payments });
    }
    const rows = [...map.values()].sort((a, b) => String(a.period).localeCompare(String(b.period)));
    const totals = rows.reduce<Record<string, number>>(
      (t, r) => {
        for (const k of ["billed", "collected", "discounts", "tax", "invoices", "payments"]) t[k] += Number(r[k] ?? 0);
        return t;
      },
      { billed: 0, collected: 0, discounts: 0, tax: 0, invoices: 0, payments: 0 },
    );
    res.json({ from, to, group, rows, totals });
  });

  r.get("/reports/outstanding", async (_req, res) => {
    const t = today();
    const rawRows = (await ctx.db
      .prepare(
        `SELECT i.id, i.invoice_no, i.invoice_date, i.total, i.paid, GREATEST(0, i.total - i.paid) AS balance, i.status,
                p.name AS patient_name, p.patient_code, p.phone AS patient_phone,
                GREATEST(0, (?::date - i.invoice_date::date)) AS age_days
         FROM invoices i JOIN patients p ON p.id = i.patient_id
         WHERE i.status IN ('unpaid','partial') AND (i.total - i.paid) > 0
         ORDER BY i.invoice_date ASC, i.id DESC`,
      )
      .all(t)) as Record<string, unknown>[];
    const rows = rawRows.map((r) => ({
      ...r,
      total: Number(r.total ?? 0),
      paid: Number(r.paid ?? 0),
      balance: Number(r.balance ?? 0),
      age_days: Number(r.age_days ?? 0),
    }));
    const buckets = { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
    for (const r of rows) {
      const k = r.age_days <= 30 ? "0-30" : r.age_days <= 60 ? "31-60" : r.age_days <= 90 ? "61-90" : "90+";
      buckets[k] += r.balance;
    }
    res.json({ rows, buckets, total: rows.reduce((s, r) => s + r.balance, 0) });
  });

  r.get("/reports/services", async (req, res) => {
    const { from, to } = range(req.query);
    const rows = (await ctx.db
      .prepare(
        `SELECT COALESCE(s.name, ii.description) AS service, SUM(ii.quantity) quantity, SUM(ii.quantity * ii.unit_price) gross,
                SUM(ii.discount) discounts, SUM(ii.tax) tax, SUM(ii.total) total, COUNT(DISTINCT ii.invoice_id) invoices
         FROM invoice_items ii JOIN invoices i ON i.id = ii.invoice_id LEFT JOIN services s ON s.id = ii.service_id
         WHERE i.status != 'void' AND i.invoice_date BETWEEN ? AND ? GROUP BY service ORDER BY total DESC`,
      )
      .all(from, to)) as { total: number }[];
    res.json({ from, to, rows, total: rows.reduce((s, r) => s + r.total, 0) });
  });

  r.get("/reports/methods", async (req, res) => {
    const { from, to } = range(req.query);
    const rows = (await ctx.db
      .prepare("SELECT method, SUM(amount) total, COUNT(*) count FROM payments WHERE paid_on BETWEEN ? AND ? GROUP BY method ORDER BY total DESC")
      .all(from, to)) as { total: number }[];
    res.json({ from, to, rows, total: rows.reduce((s, r) => s + r.total, 0) });
  });

  r.get("/reports/payments", async (req, res) => {
    const { from, to } = range(req.query);
    const rows = (await ctx.db
      .prepare(
        `SELECT pay.id, pay.receipt_no, pay.paid_on, pay.amount, pay.method, pay.reference,
                i.id AS invoice_id, i.invoice_no, p.id AS patient_id, p.name AS patient_name, p.patient_code
         FROM payments pay
         JOIN invoices i ON i.id = pay.invoice_id
         JOIN patients p ON p.id = i.patient_id
         WHERE pay.paid_on BETWEEN ? AND ?
         ORDER BY pay.paid_on DESC, pay.id DESC LIMIT 1000`,
      )
      .all(from, to)) as { amount: number }[];
    res.json({ from, to, rows, count: rows.length, total: rows.reduce((s, r) => s + r.amount, 0) });
  });

  r.get("/reports/patients", async (req, res) => {
    const { from, to } = range(req.query);
    const raw = (await ctx.db
      .prepare(
        `SELECT p.id, p.patient_code, p.name, COUNT(i.id) invoices, COALESCE(SUM(i.total),0) billed, COALESCE(SUM(i.paid),0) paid,
                COALESCE(SUM(CASE WHEN i.status IN ('unpaid','partial') THEN i.total - i.paid ELSE 0 END), 0) outstanding,
                MAX(i.invoice_date) last_invoice
         FROM patients p JOIN invoices i ON i.patient_id = p.id
         WHERE i.status != 'void' AND i.invoice_date BETWEEN ? AND ? GROUP BY p.id ORDER BY billed DESC`,
      )
      .all(from, to)) as Record<string, unknown>[];
    const rows = raw.map((r) => ({
      ...r,
      invoices: Number(r.invoices ?? 0),
      billed: Number(r.billed ?? 0),
      paid: Number(r.paid ?? 0),
      outstanding: Number(r.outstanding ?? 0),
    }));
    res.json({ from, to, rows });
  });

  return r;
}
