import { Download, FileSpreadsheet, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { downloadCsv, get, saveAsPdf } from "../api";
import { useAuth } from "../auth";
import { downloadReportPdf } from "../pdf";
import { Button, Empty, MobileList, MobileRow, PageTitle, StatusBadge, fmtDate, money, todayLocal, useLoad, useToast } from "../ui";

type Tab = "revenue" | "outstanding" | "payments" | "services" | "methods" | "patients";
const tabs: { id: Tab; label: string }[] = [
  { id: "revenue", label: "Daily & monthly revenue" },
  { id: "outstanding", label: "Outstanding payments" },
  { id: "payments", label: "Payment history" },
  { id: "services", label: "Service-wise" },
  { id: "methods", label: "Payment methods" },
  { id: "patients", label: "Patient billing" },
];
const rupees = (p: number) => ((Number(p) || 0) / 100).toFixed(2);
const shift = (iso: string, days: number) => {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return new Intl.DateTimeFormat("en-CA").format(d);
};

export function ReportsPage() {
  const { clinicName } = useAuth();
  const nav = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const initialTab = tabs.find((x) => x.id === params.get("tab"))?.id ?? "revenue";
  const [tab, setTab] = useState<Tab>(initialTab);

  useEffect(() => {
    const urlTab = tabs.find((x) => x.id === params.get("tab"))?.id;
    if (urlTab && urlTab !== tab) setTab(urlTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const selectTab = (next: Tab) => {
    setTab(next);
    setParams(next === "revenue" ? {} : { tab: next }, { replace: true });
  };

  const t = todayLocal();
  const [from, setFrom] = useState(t.slice(0, 8) + "01");
  const [to, setTo] = useState(t);
  const [group, setGroup] = useState<"day" | "week" | "month">("day");
  const presets = [
    { label: "Today", f: t, t, g: "day" as const },
    { label: "Last 7 days", f: shift(t, -6), t, g: "day" as const },
    { label: "This month", f: t.slice(0, 8) + "01", t, g: "day" as const },
    { label: "Last 12 months", f: shift(t, -364), t, g: "month" as const },
  ];
  const qs = `from=${from}&to=${to}`;

  // Tag loaded payload with its tab kind so switching tabs NEVER renders mismatched shapes
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: loaded, loading, error } = useLoad<{ kind: Tab; payload: any }>(
    async () => {
      const url =
        tab === "revenue"
          ? `/reports/revenue?${qs}&group=${group}`
          : tab === "outstanding"
            ? "/reports/outstanding"
            : `/reports/${tab}?${qs}`;
      return { kind: tab, payload: await get(url) };
    },
    [tab, from, to, group],
  );

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const data: any = loaded?.kind === tab ? loaded.payload : null;
  const rows: Record<string, number & string>[] = Array.isArray(data?.rows) ? data.rows : [];
  const buckets: Record<string, number> = data?.buckets ?? { "0-30": 0, "31-60": 0, "61-90": 0, "90+": 0 };
  const revTotals = data?.totals ?? { billed: 0, collected: 0, discounts: 0, tax: 0, invoices: 0, payments: 0 };

  function exportCsv() {
    if (!data) return;
    const name = `${tab}-report-${tab === "outstanding" ? t : `${from}_to_${to}`}.csv`;
    if (tab === "revenue")
      downloadCsv(name, [
        ["Period", "Invoices", "Billed (INR)", "Discounts (INR)", "Tax (INR)", "Payments", "Collected (INR)"],
        ...rows.map((r) => [r.period, r.invoices, rupees(r.billed), rupees(r.discounts), rupees(r.tax), r.payments, rupees(r.collected)]),
        ["Total", revTotals.invoices, rupees(revTotals.billed), rupees(revTotals.discounts), rupees(revTotals.tax), revTotals.payments, rupees(revTotals.collected)],
      ]);
    if (tab === "outstanding")
      downloadCsv(name, [
        ["Invoice", "Date", "Patient", "Patient ID", "Phone", "Total (INR)", "Paid (INR)", "Outstanding (INR)", "Age (days)"],
        ...rows.map((r) => [r.invoice_no, r.invoice_date, r.patient_name, r.patient_code, r.patient_phone ?? "", rupees(r.total), rupees(r.paid), rupees(r.balance), r.age_days]),
      ]);
    if (tab === "payments")
      downloadCsv(name, [
        ["Receipt No", "Date", "Patient", "Patient ID", "Invoice No", "Method", "Reference", "Amount (INR)"],
        ...rows.map((r) => [r.receipt_no, r.paid_on, r.patient_name, r.patient_code, r.invoice_no, r.method, r.reference ?? "", rupees(r.amount)]),
      ]);
    if (tab === "services")
      downloadCsv(name, [
        ["Service", "Quantity", "Gross (INR)", "Discounts (INR)", "Tax (INR)", "Net (INR)", "Invoices"],
        ...rows.map((r) => [r.service, r.quantity, rupees(r.gross), rupees(r.discounts), rupees(r.tax), rupees(r.total), r.invoices]),
      ]);
    if (tab === "methods")
      downloadCsv(name, [
        ["Method", "Payments", "Amount (INR)"],
        ...rows.map((r) => [r.method, r.count, rupees(r.total)]),
      ]);
    if (tab === "patients")
      downloadCsv(name, [
        ["Patient ID", "Name", "Invoices", "Billed (INR)", "Paid (INR)", "Outstanding (INR)", "Last invoice"],
        ...rows.map((r) => [r.patient_code, r.name, r.invoices, rupees(r.billed), rupees(r.paid), rupees(r.outstanding), r.last_invoice]),
      ]);
    toast("CSV report downloaded");
  }

  function exportPdf() {
    if (!data) return;
    const fileName = `${tab}-report-${tab === "outstanding" ? t : `${from}-to-${to}`}.pdf`;
    if (window.desktop) return void saveAsPdf(fileName);
    const label = tabs.find((x) => x.id === tab)?.label ?? "Report";
    const subtitle = tab === "outstanding" ? `As of ${fmtDate(t)}` : `${fmtDate(from)} to ${fmtDate(to)}`;

    if (tab === "revenue") {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        kpis: [
          { label: "Total Billed", value: `Rs. ${rupees(revTotals.billed)}` },
          { label: "Total Collected", value: `Rs. ${rupees(revTotals.collected)}` },
          { label: "Discounts", value: `Rs. ${rupees(revTotals.discounts)}` },
          { label: "Payments", value: String(revTotals.payments) },
        ],
        headers: ["Period", "Invoices", "Billed (INR)", "Discounts", "Payments", "Collected (INR)"],
        rightAlignCols: [1, 2, 3, 4, 5],
        rows: rows.map((r) => [group === "day" ? fmtDate(r.period) : r.period, r.invoices, rupees(r.billed), rupees(r.discounts), r.payments, rupees(r.collected)]),
      });
    } else if (tab === "outstanding") {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        kpis: [
          { label: "Total Outstanding", value: `Rs. ${rupees(data.total ?? 0)}` },
          { label: "0-30 Days", value: `Rs. ${rupees(buckets["0-30"] ?? 0)}` },
          { label: "31-60 Days", value: `Rs. ${rupees(buckets["31-60"] ?? 0)}` },
          { label: "61+ Days", value: `Rs. ${rupees((buckets["61-90"] ?? 0) + (buckets["90+"] ?? 0))}` },
        ],
        headers: ["Invoice", "Date", "Patient", "Total (INR)", "Paid (INR)", "Outstanding (INR)", "Age"],
        rightAlignCols: [3, 4, 5, 6],
        rows: rows.map((r) => [r.invoice_no, fmtDate(r.invoice_date), r.patient_name, rupees(r.total), rupees(r.paid), rupees(r.balance), `${r.age_days}d`]),
      });
    } else if (tab === "payments") {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        kpis: [
          { label: "Receipts Count", value: String(data.count ?? 0) },
          { label: "Total Collected", value: `Rs. ${rupees(data.total ?? 0)}` },
        ],
        headers: ["Receipt No", "Date", "Patient", "Invoice", "Method", "Amount (INR)"],
        rightAlignCols: [5],
        rows: rows.map((r) => [r.receipt_no, fmtDate(r.paid_on), r.patient_name, r.invoice_no, r.method, rupees(r.amount)]),
      });
    } else if (tab === "services") {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        kpis: [{ label: "Net Service Revenue", value: `Rs. ${rupees(data.total ?? 0)}` }],
        headers: ["Service", "Sessions", "Gross (INR)", "Discounts", "Net (INR)"],
        rightAlignCols: [1, 2, 3, 4],
        rows: rows.map((r) => [r.service, r.quantity, rupees(r.gross), rupees(r.discounts), rupees(r.total)]),
      });
    } else if (tab === "methods") {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        kpis: [{ label: "Total Collected", value: `Rs. ${rupees(data.total ?? 0)}` }],
        headers: ["Payment Method", "Transactions", "Amount (INR)"],
        rightAlignCols: [1, 2],
        rows: rows.map((r) => [r.method, r.count, rupees(r.total)]),
      });
    } else {
      downloadReportPdf({
        clinicName,
        title: label,
        subtitle,
        fileName,
        headers: ["Patient", "ID", "Invoices", "Billed (INR)", "Paid (INR)", "Outstanding (INR)"],
        rightAlignCols: [2, 3, 4, 5],
        rows: rows.map((r) => [r.name, r.patient_code, r.invoices, rupees(r.billed), rupees(r.paid), rupees(r.outstanding)]),
      });
    }
    toast("Report PDF downloaded");
  }

  return (
    <div>
      <PageTitle
        title="Reports"
        subtitle="Daily collections, monthly revenue, outstanding balances and payment history."
        actions={
          <div className="flex flex-wrap gap-2" data-guide-id="reports-export-btns">
            <Button variant="secondary" onClick={exportCsv} disabled={!data}>
              <FileSpreadsheet className="h-4 w-4" /> CSV
            </Button>
            <Button variant="secondary" onClick={() => window.print()}>
              <Printer className="h-4 w-4" /> Print
            </Button>
            <Button onClick={exportPdf} disabled={!data}>
              <Download className="h-4 w-4" /> Download PDF
            </Button>
          </div>
        }
      />

      <div className="no-print mb-4 flex flex-wrap gap-1 rounded-xl border border-line bg-white p-1" role="tablist" data-guide-id="reports-tabs">
        {tabs.map((x) => (
          <button
            key={x.id}
            role="tab"
            aria-selected={tab === x.id}
            onClick={() => selectTab(x.id)}
            className={`rounded-lg px-3.5 py-2 text-sm font-semibold ${
              tab === x.id ? "bg-navy-900 text-white" : "text-navy-800 hover:bg-teal-50"
            }`}
          >
            {x.label}
          </button>
        ))}
      </div>

      {tab !== "outstanding" && (
        <div className="no-print card mb-4 flex flex-wrap items-end gap-3 p-4" data-guide-id="reports-date-controls">
          <label>
            <span className="label">From</span>
            <input type="date" className="input" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label>
            <span className="label">To</span>
            <input type="date" className="input" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
          {tab === "revenue" && (
            <label>
              <span className="label">Group by</span>
              <select className="input" value={group} onChange={(e) => setGroup(e.target.value as typeof group)}>
                <option value="day">Daily collections</option>
                <option value="week">Weekly</option>
                <option value="month">Monthly revenue</option>
              </select>
            </label>
          )}
          <div className="flex flex-wrap gap-1">
            {presets.map((p) => (
              <Button
                key={p.label}
                size="sm"
                variant={from === p.f && to === p.t ? "primary" : "ghost"}
                onClick={() => {
                  setFrom(p.f);
                  setTo(p.t);
                  if (tab === "revenue") setGroup(p.g);
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="print-area card overflow-hidden">
        <div className="hidden border-b border-line p-5 print:block">
          <p className="font-display text-xl text-navy-900">
            {clinicName} — {tabs.find((x) => x.id === tab)?.label} report
          </p>
          <p className="text-xs text-muted">
            {tab === "outstanding" ? `As of ${fmtDate(t)}` : `${fmtDate(from)} to ${fmtDate(to)}`} · Generated{" "}
            {new Date().toLocaleString("en-IN")}
          </p>
        </div>

        {error && <p className="p-5 text-rose-600">{error}</p>}
        {!data && loading && !error && <p className="p-8 text-center text-sm text-muted">Loading {tabs.find((x) => x.id === tab)?.label.toLowerCase()}…</p>}

        {data && (
          <div className={loading ? "opacity-60" : ""}>
            {tab === "revenue" && (
              <>
                <div className="grid grid-cols-2 divide-x divide-line border-b border-line md:grid-cols-4">
                  {[
                    ["Billed", revTotals.billed],
                    ["Collected", revTotals.collected],
                    ["Discounts given", revTotals.discounts],
                    ["Tax", revTotals.tax],
                  ].map(([k, v]) => (
                    <div key={k as string} className="p-5">
                      <p className="text-xs text-muted uppercase">{k}</p>
                      <p className="num mt-1 text-xl font-semibold text-navy-900">{money(v as number)}</p>
                    </div>
                  ))}
                </div>
                {rows.length === 0 ? (
                  <Empty title="No activity in this period" />
                ) : (
                  <>
                    <MobileList>
                      {rows.map((r) => (
                        <MobileRow
                          key={r.period}
                          title={group === "day" ? fmtDate(r.period) : r.period}
                          meta={`${r.invoices} invoice(s) · Billed ${money(r.billed)} · ${r.payments} payment(s)`}
                          right={<span className="text-teal-700">{money(r.collected)}</span>}
                        />
                      ))}
                    </MobileList>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Period</th>
                            <th className="text-right">Invoices</th>
                            <th className="text-right">Billed</th>
                            <th className="text-right">Discounts</th>
                            <th className="text-right">Tax</th>
                            <th className="text-right">Payments</th>
                            <th className="text-right">Collected</th>
                          </tr>
                        </thead>
                        <tbody className="num">
                          {rows.map((r) => (
                            <tr key={r.period}>
                              <td>{group === "day" ? fmtDate(r.period) : r.period}</td>
                              <td className="text-right">{r.invoices}</td>
                              <td className="text-right">{money(r.billed)}</td>
                              <td className="text-right">{money(r.discounts)}</td>
                              <td className="text-right">{money(r.tax)}</td>
                              <td className="text-right">{r.payments}</td>
                              <td className="text-right font-semibold">{money(r.collected)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}

            {tab === "outstanding" && (
              <>
                <div className="grid grid-cols-2 divide-x divide-line border-b border-line md:grid-cols-5">
                  <div className="col-span-2 border-b border-line p-5 md:col-span-1 md:border-b-0">
                    <p className="text-xs text-muted uppercase">Total outstanding</p>
                    <p className="num mt-1 text-xl font-semibold text-rose-700">{money(data.total ?? 0)}</p>
                    <p className="mt-0.5 text-xs text-muted">{rows.length} open invoice{rows.length === 1 ? "" : "s"}</p>
                  </div>
                  {(["0-30", "31-60", "61-90", "90+"] as const).map((k) => (
                    <div key={k} className="p-5">
                      <p className="text-xs text-muted uppercase">{k} days</p>
                      <p className="num mt-1 text-xl font-semibold">{money(buckets[k] ?? 0)}</p>
                    </div>
                  ))}
                </div>
                {rows.length === 0 ? (
                  <Empty title="Nothing outstanding — all invoices are settled">
                    Invoices created without full payment appear here automatically until settled.
                  </Empty>
                ) : (
                  <>
                    <MobileList>
                      {rows.map((r) => (
                        <MobileRow
                          key={r.id}
                          onClick={() => nav(`/invoices/${r.id}`)}
                          title={r.patient_name}
                          meta={
                            <>
                              {r.invoice_no} · {fmtDate(r.invoice_date)} · {r.age_days}d old
                              {r.patient_phone ? ` · ${r.patient_phone}` : ""}
                              <span className="block">
                                Total {money(r.total)} · Paid {money(r.paid)}
                              </span>
                            </>
                          }
                          right={<span className="text-rose-700">{money(r.balance)}</span>}
                          badge={<StatusBadge status={r.status} />}
                        />
                      ))}
                    </MobileList>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Invoice</th>
                            <th>Date</th>
                            <th>Patient</th>
                            <th>Phone</th>
                            <th className="text-right">Total</th>
                            <th className="text-right">Paid</th>
                            <th className="text-right">Outstanding</th>
                            <th className="text-right">Age</th>
                            <th>Status</th>
                          </tr>
                        </thead>
                        <tbody className="num">
                          {rows.map((r) => (
                            <tr key={r.id} className="row-link" onClick={() => nav(`/invoices/${r.id}`)}>
                              <td className="font-medium text-navy-900">{r.invoice_no}</td>
                              <td>{fmtDate(r.invoice_date)}</td>
                              <td>{r.patient_name}</td>
                              <td>{r.patient_phone ?? "—"}</td>
                              <td className="text-right">{money(r.total)}</td>
                              <td className="text-right">{money(r.paid)}</td>
                              <td className="text-right font-semibold text-rose-700">{money(r.balance)}</td>
                              <td className="text-right">{r.age_days}d</td>
                              <td>
                                <StatusBadge status={r.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}

            {tab === "payments" && (
              <>
                <div className="grid grid-cols-2 divide-x divide-line border-b border-line">
                  <div className="p-5">
                    <p className="text-xs text-muted uppercase">Total collected</p>
                    <p className="num mt-1 text-xl font-semibold text-teal-700">{money(data.total ?? 0)}</p>
                  </div>
                  <div className="p-5">
                    <p className="text-xs text-muted uppercase">Receipts recorded</p>
                    <p className="num mt-1 text-xl font-semibold text-navy-900">{data.count ?? 0}</p>
                  </div>
                </div>
                {rows.length === 0 ? (
                  <Empty title="No payments in this period" />
                ) : (
                  <>
                    <MobileList>
                      {rows.map((r) => (
                        <MobileRow
                          key={r.id}
                          onClick={() => nav(`/receipts/${r.id}`)}
                          title={r.patient_name}
                          meta={`${r.receipt_no} · ${r.method} · ${fmtDate(r.paid_on)}`}
                          right={money(r.amount)}
                        />
                      ))}
                    </MobileList>
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Receipt</th>
                            <th>Date</th>
                            <th>Patient</th>
                            <th>Invoice</th>
                            <th>Method</th>
                            <th>Reference</th>
                            <th className="text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="num">
                          {rows.map((r) => (
                            <tr key={r.id} className="row-link" onClick={() => nav(`/receipts/${r.id}`)}>
                              <td className="font-medium text-navy-900">{r.receipt_no}</td>
                              <td>{fmtDate(r.paid_on)}</td>
                              <td>
                                {r.patient_name} <span className="text-xs text-muted">{r.patient_code}</span>
                              </td>
                              <td className="text-teal-700">{r.invoice_no}</td>
                              <td>{r.method}</td>
                              <td className="text-muted">{r.reference ?? "—"}</td>
                              <td className="text-right font-semibold">{money(r.amount)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </>
            )}

            {tab === "services" &&
              (rows.length === 0 ? (
                <Empty title="No services billed in this period" />
              ) : (
                <>
                  <MobileList>
                    {rows.map((r) => (
                      <MobileRow
                        key={r.service}
                        title={r.service}
                        meta={`${r.quantity} session(s) · ${r.invoices} invoice(s)`}
                        right={money(r.total)}
                      />
                    ))}
                  </MobileList>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Service</th>
                          <th className="text-right">Qty / sessions</th>
                          <th className="text-right">Gross</th>
                          <th className="text-right">Discounts</th>
                          <th className="text-right">Tax</th>
                          <th className="text-right">Net revenue</th>
                          <th className="text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody className="num">
                        {rows.map((r) => (
                          <tr key={r.service}>
                            <td className="font-medium">{r.service}</td>
                            <td className="text-right">{r.quantity}</td>
                            <td className="text-right">{money(r.gross)}</td>
                            <td className="text-right">{money(r.discounts)}</td>
                            <td className="text-right">{money(r.tax)}</td>
                            <td className="text-right font-semibold">{money(r.total)}</td>
                            <td className="text-right text-muted">{data.total ? Math.round((r.total / data.total) * 100) : 0}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ))}

            {tab === "methods" &&
              (rows.length === 0 ? (
                <Empty title="No payments in this period" />
              ) : (
                <>
                  <MobileList>
                    {rows.map((r) => (
                      <MobileRow
                        key={r.method}
                        title={r.method}
                        meta={`${r.count} payment(s) · ${data.total ? Math.round((r.total / data.total) * 100) : 0}% share`}
                        right={money(r.total)}
                      />
                    ))}
                  </MobileList>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Method</th>
                          <th className="text-right">Payments</th>
                          <th className="text-right">Amount</th>
                          <th className="text-right">Share</th>
                        </tr>
                      </thead>
                      <tbody className="num">
                        {rows.map((r) => (
                          <tr key={r.method}>
                            <td className="font-medium">{r.method}</td>
                            <td className="text-right">{r.count}</td>
                            <td className="text-right font-semibold">{money(r.total)}</td>
                            <td className="text-right text-muted">{data.total ? Math.round((r.total / data.total) * 100) : 0}%</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr>
                          <td className="font-semibold">Total</td>
                          <td />
                          <td className="num text-right font-semibold">{money(data.total ?? 0)}</td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </>
              ))}

            {tab === "patients" &&
              (rows.length === 0 ? (
                <Empty title="No billing in this period" />
              ) : (
                <>
                  <MobileList>
                    {rows.map((r) => (
                      <MobileRow
                        key={r.id}
                        onClick={() => nav(`/patients/${r.id}`)}
                        title={r.name}
                        meta={`${r.patient_code} · ${r.invoices} invoice(s) · Billed ${money(r.billed)}`}
                        right={
                          <span className={Number(r.outstanding) > 0 ? "text-rose-700" : "text-muted"}>
                            {Number(r.outstanding) > 0 ? `${money(r.outstanding)} due` : money(0)}
                          </span>
                        }
                      />
                    ))}
                  </MobileList>
                  <div className="hidden overflow-x-auto sm:block">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Patient</th>
                          <th>ID</th>
                          <th className="text-right">Invoices</th>
                          <th className="text-right">Billed</th>
                          <th className="text-right">Paid</th>
                          <th className="text-right">Outstanding</th>
                          <th>Last invoice</th>
                        </tr>
                      </thead>
                      <tbody className="num">
                        {rows.map((r) => (
                          <tr key={r.id} className="row-link" onClick={() => nav(`/patients/${r.id}`)}>
                            <td className="font-medium">{r.name}</td>
                            <td className="text-muted">{r.patient_code}</td>
                            <td className="text-right">{r.invoices}</td>
                            <td className="text-right">{money(r.billed)}</td>
                            <td className="text-right">{money(r.paid)}</td>
                            <td className={`text-right ${Number(r.outstanding) > 0 ? "font-semibold text-rose-700" : ""}`}>
                              {money(r.outstanding)}
                            </td>
                            <td>{fmtDate(r.last_invoice)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}
