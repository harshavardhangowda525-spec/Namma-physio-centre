import { FilePlus2, FileSpreadsheet, FileText, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { get } from "../api";
import { useAuth } from "../auth";
import { Button, Empty, FilterBar, MobileList, MobileRow, PageTitle, StatusBadge, fmtDate, money, useLoad } from "../ui";

type Row = { id: number; invoice_no: string; invoice_date: string; total: number; paid: number; balance?: number; status: string; patient_name: string; patient_code: string };

export function InvoicesPage() {
  const { can } = useAuth();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState("");
  const [dq, setDq] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(0);
  useEffect(() => {
    setStatus(params.get("status") ?? "");
    setPage(0);
  }, [params]);
  useEffect(() => {
    if (!q) {
      setDq("");
      setPage(0);
      return;
    }
    const t = setTimeout(() => (setDq(q), setPage(0)), 150);
    return () => clearTimeout(t);
  }, [q]);
  const { data, loading } = useLoad(
    () => get<{ total: number; outstandingTotal?: number; items: Row[] }>(`/invoices?q=${encodeURIComponent(dq)}&status=${status}&from=${from}&to=${to}&limit=50&offset=${page * 50}`),
    [dq, status, from, to, page],
  );
  const dueOf = (i: Row) => (i.status === "void" ? 0 : Math.max(0, Number(i.balance ?? Number(i.total) - Number(i.paid))));
  return (
    <div>
      <PageTitle
        title="Invoices"
        subtitle={data ? `${data.total} invoice${data.total === 1 ? "" : "s"}` : " "}
        actions={
          <>
            {can("detailed_bills.read") && (
              <Button variant="secondary" onClick={() => nav("/detailed-bills")}>
                <FileSpreadsheet className="h-4 w-4" /> Detailed Physiotherapy Bills
              </Button>
            )}
            {can("invoices.write") && (
              <Button onClick={() => nav("/invoices/new")}>
                <FilePlus2 className="h-4 w-4" /> New invoice
              </Button>
            )}
          </>
        }
      />
      <div className="card overflow-hidden">
        <FilterBar
          active={[status, from, to].filter(Boolean).length}
          search={
            <label className="relative block">
              <span className="sr-only">Search invoices</span>
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
              <input className="input pl-9" data-guide-id="invoices-search-input" placeholder="Search invoices" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          }
        >
          <select className="input sm:!w-40" data-guide-id="invoices-status-filter" value={status} onChange={(e) => (setStatus(e.target.value), setPage(0))} aria-label="Status">
            <option value="">All statuses</option><option value="outstanding">Outstanding</option><option value="unpaid">Unpaid</option><option value="partial">Part-paid</option><option value="paid">Paid</option><option value="void">Void</option>
          </select>
          <input className="input sm:!w-40" type="date" value={from} onChange={(e) => (setFrom(e.target.value), setPage(0))} aria-label="From date" />
          <input className="input sm:!w-40" type="date" value={to} onChange={(e) => (setTo(e.target.value), setPage(0))} aria-label="To date" />
        </FilterBar>
        {data && (status === "outstanding" || (data.outstandingTotal ?? 0) > 0) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-rose-50/50 px-4 py-2.5 text-xs">
            <span className="font-medium text-navy-900">
              Outstanding payments across matching invoices:{" "}
              <strong className="num text-rose-700">{money(data.outstandingTotal ?? data.items.reduce((s, i) => s + dueOf(i), 0))}</strong>
            </span>
            {status !== "outstanding" ? (
              <button type="button" onClick={() => (setStatus("outstanding"), setPage(0))} className="font-semibold text-teal-700 hover:underline">
                Show only outstanding
              </button>
            ) : (
              <button type="button" onClick={() => (setStatus(""), setPage(0))} className="font-semibold text-teal-700 hover:underline">
                Show all invoices
              </button>
            )}
          </div>
        )}
        {data && data.items.length === 0 ? <Empty icon={<FileText className="h-5 w-5" />} title="No invoices found" /> : (
          <>
          <MobileList className={loading ? "opacity-60" : ""}>
            {data?.items.map((i) => {
              const due = dueOf(i);
              return (
                <MobileRow
                  key={i.id}
                  onClick={() => nav(`/invoices/${i.id}`)}
                  title={i.patient_name}
                  meta={<>{i.invoice_no} · {fmtDate(i.invoice_date)}<span className={`block ${due > 0 ? "font-semibold text-rose-700" : "text-muted"}`}>Outstanding {i.status === "void" ? "—" : money(due)}</span></>}
                  right={money(i.total)}
                  badge={<StatusBadge status={i.status} />}
                />
              );
            })}
          </MobileList>
          <div className="hidden overflow-x-auto sm:block">
            <table className="table">
              <thead><tr><th>Invoice</th><th>Date</th><th>Patient</th><th className="text-right">Total</th><th className="text-right">Outstanding</th><th>Status</th></tr></thead>
              <tbody className={loading ? "opacity-60" : ""}>
                {data?.items.map((i) => {
                  const due = dueOf(i);
                  return (
                  <tr key={i.id} className="row-link" onClick={() => nav(`/invoices/${i.id}`)}>
                    <td className="font-medium text-navy-900">{i.invoice_no}</td>
                    <td>{fmtDate(i.invoice_date)}</td>
                    <td>{i.patient_name} <span className="text-xs text-muted">{i.patient_code}</span></td>
                    <td className="num text-right">{money(i.total)}</td>
                    <td className={`num text-right ${i.status !== "void" && due > 0 ? "font-semibold text-rose-700" : "text-muted"}`}>{i.status === "void" ? "—" : money(due)}</td>
                    <td><StatusBadge status={i.status} /></td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
        {data && data.total > 50 && (
          <div className="flex items-center justify-end gap-2 p-4 text-sm">
            <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</Button>
            <span className="text-muted">Page {page + 1} of {Math.ceil(data.total / 50)}</span>
            <Button size="sm" variant="secondary" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </div>
    </div>
  );
}
