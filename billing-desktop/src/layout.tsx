import { BarChart3, CalendarDays, CalendarPlus, FilePlus2, FileSpreadsheet, FileText, Inbox, LayoutDashboard, LogOut, MoreHorizontal, PenTool, Plus, RotateCcw, Settings, ShieldCheck, Sparkles, UserPlus, Users, WifiOff, X } from "lucide-react";
import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router";
import type { Role, SessionUser } from "../shared/types";
import { IS_DEMO, post, prefetchGet } from "./api";
import { useAssistant } from "./assistant";
import { useAuth } from "./auth";
import { Logo, useToast } from "./ui";
import { InstallAppCard } from "./install-app";

export function Layout() {
  const { user, setUser, logout, can } = useAuth();
  const assistant = useAssistant();
  const navTo = useNavigate();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [quick, setQuick] = useState(false);
  const { pathname, search } = useLocation();
  const onSignTab = pathname === "/settings" && /tab=sign\b/.test(search);
  useEffect(() => {
    setOpen(false);
    setQuick(false);
  }, [pathname]);
  const canReadInquiries = can("inquiries.read");
  const canReadPatients = can("patients.read");
  const canReadInvoices = can("invoices.read");

  // Warm common clinic datasets right after initial screen paint so tab switches feel instant
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      prefetchGet("/settings");
      if (canReadInvoices) {
        prefetchGet("/services");
        prefetchGet("/invoices?q=&status=&from=&to=&limit=50&offset=0");
      }
      if (canReadPatients) {
        prefetchGet("/patients?q=&limit=50&offset=0");
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [user, canReadInvoices, canReadPatients]);

  useEffect(() => {
    if (IS_DEMO || !canReadInquiries) return;
    const onOnline = () => {
      void post("/inquiries/sync").catch(() => {});
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [canReadInquiries]);

  const nav = [
    { to: "/", label: "Dashboard", icon: LayoutDashboard, show: true },
    { to: "/patients", label: "Patients", icon: Users, show: can("patients.read") },
    { to: "/invoices", label: "Invoices", icon: FileText, show: can("invoices.read") },
    { to: "/detailed-bills", label: "Detailed Physiotherapy Bills", icon: FileSpreadsheet, show: can("detailed_bills.read") },
    { to: "/appointments", label: "Appointments", icon: CalendarDays, show: can("appointments.read") },
    { to: "/inquiries", label: "Appointment Inquiries", icon: Inbox, show: canReadInquiries },
    { to: "/reports", label: "Reports", icon: BarChart3, show: can("reports.read") },
    { to: "/settings?tab=sign", label: "Sign & stamp", icon: PenTool, show: can("signatures.manage") || can("settings.write") },
    { to: "/settings", label: "Settings", icon: Settings, show: true },
  ];

  // Phone bottom tab bar (the desktop sidebar is unchanged)
  const tabs = [
    { to: "/", label: "Home", icon: LayoutDashboard, show: true, match: (p: string) => p === "/" },
    { to: "/patients", label: "Patients", icon: Users, show: can("patients.read"), match: (p: string) => p.startsWith("/patients") },
    { to: "/invoices", label: "Bills", icon: FileText, show: can("invoices.read") || can("detailed_bills.read"), match: (p: string) => /^\/(invoices|detailed-bills|receipts)/.test(p) },
    { to: "/appointments", label: "Appointments", icon: CalendarDays, show: can("appointments.read"), match: (p: string) => p.startsWith("/appointments") },
  ].filter((t) => t.show);
  const moreActive = !tabs.some((t) => t.match(pathname));

  // Quick-create "+" button: shown on list screens, hidden on editors/document views that have their own bottom bar
  const quickActions = [
    { label: "New invoice", to: "/invoices/new", icon: FilePlus2, show: can("invoices.write") },
    { label: "New detailed physiotherapy bill", to: "/detailed-bills/new", icon: FileSpreadsheet, show: can("detailed_bills.write") },
    { label: "New patient", to: "/patients?new=1", icon: UserPlus, show: can("patients.write") },
    { label: "New appointment", to: "/appointments?new=1", icon: CalendarPlus, show: can("appointments.write") },
  ].filter((a) => a.show);
  const showFab = quickActions.length > 0 && /^\/(|patients|invoices|detailed-bills|appointments|inquiries|reports)$/.test(pathname);

  async function switchRole(role: Role) {
    const r = await post<{ user: SessionUser }>("/demo/switch-role", { role });
    setUser(r.user);
    navTo("/");
    toast(`Viewing demo as ${r.user.displayName} (${role})`);
  }

  async function resetDemo() {
    const r = await post<{ user: SessionUser }>("/demo/reset");
    setUser(r.user);
    navTo("/");
    window.location.reload();
  }

  const sidebarBody = (
    <>
      <div className="flex items-center justify-between px-2">
        <Logo />
        <button type="button" onClick={() => setOpen(false)} aria-label="Close navigation" className="grid h-9 w-9 place-items-center rounded-lg text-navy-800 hover:bg-cream lg:hidden">
          <X className="h-5 w-5" />
        </button>
      </div>
      <nav className="mt-8 grid gap-1" aria-label="Main">
        {nav.filter((n) => n.show).map((n) => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.to === "/"}
            onClick={() => setOpen(false)}
            className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-3 text-[15px] lg:py-2.5 lg:text-sm font-medium transition ${(n.to.startsWith("/settings") ? isActive && (n.to.includes("tab=sign") === onSignTab) : isActive) ? "bg-navy-900 text-white shadow-sm" : "text-navy-800 hover:bg-teal-50 hover:text-teal-700"}`}
          >
            <n.icon className="h-[18px] w-[18px] shrink-0" /> {n.label}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto space-y-3 pt-6">
        <InstallAppCard />
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            assistant.setOpen(true);
          }}
          data-guide-id="assistant-sidebar-btn"
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/90 px-3 py-2.5 text-left text-xs font-semibold text-teal-950 transition hover:bg-teal-100/80"
        >
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-teal-700" />
            <span>Secure Data Assistant</span>
          </span>
          {assistant.suggestionCount > 0 && (
            <span className="rounded-full bg-teal-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
              {assistant.suggestionCount}
            </span>
          )}
        </button>
        {IS_DEMO ? (
          <p className="flex items-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-xs text-teal-800" title="In clinic installation, runs 100% offline on 127.0.0.1">
            <Sparkles className="h-3.5 w-3.5 shrink-0" /> Demo sandbox · Browser only
          </p>
        ) : /^(127\.0\.0\.1|localhost)$/.test(window.location.hostname) ? (
          <p className="flex items-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-xs text-teal-800">
            <WifiOff className="h-3.5 w-3.5 shrink-0" /> Local &amp; offline · 127.0.0.1
          </p>
        ) : (
          <p className="flex items-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-xs text-teal-800">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" /> Private &amp; secure · signed in
          </p>
        )}
        <div className="rounded-xl border border-line bg-white p-3">
          <p className="truncate text-sm font-semibold text-navy-900">{user?.displayName}</p>
          <p className="text-xs text-muted capitalize">{user?.role}</p>
          <button onClick={logout} className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-teal-700 hover:underline">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex min-h-dvh flex-col">
      {IS_DEMO && (
        <div className="no-print border-b border-navy-800 bg-navy-950 px-4 py-2 text-xs text-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-2">
            <p className="flex items-center gap-2">
              <span className="rounded-full bg-teal-500/20 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-teal-200 ring-1 ring-teal-400/30 uppercase">
                Interactive Demo
              </span>
              <span className="hidden text-white/80 sm:inline">Sample fictional records only — clinic installation runs privately offline on your PC.</span>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-white/75">
                <span className="hidden sm:inline">Preview role:</span>
                <select
                  aria-label="Preview role"
                  value={user?.role ?? "admin"}
                  onChange={(e) => switchRole(e.target.value as Role)}
                  className="rounded-lg border border-white/15 bg-navy-900 px-2.5 py-1 text-xs font-semibold text-white outline-none focus:border-teal-400"
                >
                  <option value="admin">Admin (Dr. Sunil Kumar)</option>
                  <option value="physiotherapist">Physiotherapist (Dr. Kavitha)</option>
                  <option value="reception">Reception (Ramesh Gowda)</option>
                </select>
              </label>
              <button
                type="button"
                onClick={resetDemo}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-xs font-semibold text-teal-200 transition hover:bg-white/10"
              >
                <RotateCcw className="h-3 w-3" /> Reset<span className="hidden sm:inline"> sample data</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile top bar */}
      <header className="no-print sticky top-0 z-30 flex items-center justify-between border-b border-line bg-ivory/95 px-4 pt-[calc(env(safe-area-inset-top)+10px)] pb-2.5 backdrop-blur lg:hidden">
        <Logo />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => assistant.setOpen(true)}
            aria-label="Open Secure Data Assistant"
            className="inline-flex h-10 items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-3 text-xs font-semibold text-teal-900 shadow-xs"
          >
            <ShieldCheck className="h-4 w-4 text-teal-700" />
            <span>Assistant</span>
            {assistant.suggestionCount > 0 && (
              <span className="rounded-full bg-teal-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                {assistant.suggestionCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label="Open account and all sections"
            className="grid h-10 w-10 place-items-center rounded-full bg-navy-900 text-sm font-semibold text-white shadow-xs"
          >
            {(user?.displayName ?? "?").replace(/^Dr\.?\s*/, "").charAt(0)}
          </button>
        </div>
      </header>

      {/* Mobile drawer */}
      {open && (
        <div className="no-print fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-navy-950/40 backdrop-blur-xs" onClick={() => setOpen(false)} />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-line bg-ivory px-4 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+20px)] shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1">
        <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-line bg-ivory px-4 py-6 lg:flex">
          {sidebarBody}
        </aside>
        <main className="min-w-0 flex-1 px-[max(0.75rem,env(safe-area-inset-left))] pt-5 pb-[calc(var(--tabbar-h)+6rem)] sm:px-6 lg:px-8 lg:py-8">
          <InstallAppCard compact className="mb-4 lg:hidden" />
          <Outlet />
        </main>
      </div>

      {/* Phone quick-create button + sheet */}
      {showFab && (
        <button
          type="button"
          onClick={() => setQuick(true)}
          aria-label="Create new"
          className="no-print fixed right-4 z-30 grid h-14 w-14 place-items-center rounded-full bg-teal-600 text-white shadow-[0_10px_30px_-8px_rgb(14_122_115/.7)] transition active:scale-95 lg:hidden"
          style={{ bottom: "calc(var(--tabbar-h) + 16px)" }}
        >
          <Plus className="h-7 w-7" />
        </button>
      )}
      {quick && (
        <div className="no-print fixed inset-0 z-50 flex items-end lg:hidden" role="dialog" aria-modal="true" aria-label="Create new">
          <div className="fixed inset-0 bg-navy-950/40 backdrop-blur-xs" onClick={() => setQuick(false)} />
          <div className="relative z-10 w-full rounded-t-3xl bg-ivory px-4 pt-3 pb-[calc(env(safe-area-inset-bottom)+16px)] shadow-2xl">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-line" />
            <p className="px-2 pb-2 text-xs font-semibold tracking-wide text-muted uppercase">Create new</p>
            <div className="grid gap-1">
              {quickActions.map((a) => (
                <button key={a.to} type="button" onClick={() => navTo(a.to)} className="flex min-h-14 items-center gap-3 rounded-2xl px-3 text-left text-[15px] font-semibold text-navy-900 active:bg-teal-50">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-teal-50 text-teal-700"><a.icon className="h-5 w-5" /></span>
                  {a.label}
                </button>
              ))}
            </div>
            <button type="button" onClick={() => setQuick(false)} className="mt-2 h-12 w-full rounded-2xl border border-line bg-white text-sm font-semibold text-navy-900">Cancel</button>
          </div>
        </div>
      )}

      {/* Phone bottom tab bar */}
      <nav
        aria-label="Main (mobile)"
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        <div className="mx-auto flex h-16 max-w-xl">
          {tabs.map((t) => {
            const active = t.match(pathname);
            return (
              <NavLink key={t.to} to={t.to} end={t.to === "/"} className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${active ? "text-teal-700" : "text-muted"}`}>
                <span className={`grid h-7 w-12 place-items-center rounded-full transition ${active ? "bg-teal-50" : ""}`}><t.icon className="h-5 w-5" /></span>
                {t.label}
              </NavLink>
            );
          })}
          <button type="button" onClick={() => setOpen(true)} className={`flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${moreActive ? "text-teal-700" : "text-muted"}`}>
            <span className={`grid h-7 w-12 place-items-center rounded-full ${moreActive ? "bg-teal-50" : ""}`}><MoreHorizontal className="h-5 w-5" /></span>
            More
          </button>
        </div>
      </nav>
    </div>
  );
}
