import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Compass,
  Database,
  ExternalLink,
  HelpCircle,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router";
import {
  ASSISTANT_IDENTITY,
  WALKTHROUGHS,
  getPermittedFeatures,
  getPermittedOnboardingTopics,
  hasAllPermissions,
  type AssistantAction,
  type AssistantContextualSuggestion,
  type AssistantResponse,
  type FeatureModule,
  type WalkthroughDefinition,
} from "../shared/assistant-knowledge";
import { ApiError, get, post } from "./api";
import { useAuth } from "./auth";

type AssistantTab = "ask" | "guide" | "actions";

type ChatTurn = {
  id: number;
  question: string;
  askedAt: string;
  response: AssistantResponse;
};

type AssistantContextValue = {
  open: boolean;
  setOpen: (v: boolean) => void;
  tab: AssistantTab;
  setTab: (t: AssistantTab) => void;
  startWalkthrough: (id: string) => void;
  openOnboarding: () => void;
  askQuestion: (q: string) => Promise<void>;
  suggestionCount: number;
};

const AssistantCtx = createContext<AssistantContextValue | null>(null);

export function useAssistant() {
  const ctx = useContext(AssistantCtx);
  if (!ctx) throw new Error("useAssistant must be used inside AssistantProvider");
  return ctx;
}

const ONBOARDING_KEY_PREFIX = "npb_onboarding_dismissed_v1_";

export function AssistantProvider({ children }: { children: ReactNode }) {
  const { user, can } = useAuth();
  const nav = useNavigate();
  const loc = useLocation();

  const [open, setOpen] = useState(false);
  const [fullScreen, setFullScreen] = useState(false);
  const [tab, setTab] = useState<AssistantTab>("ask");
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [suggestions, setSuggestions] = useState<AssistantContextualSuggestion[]>([]);
  const [defaultPrompts, setDefaultPrompts] = useState<string[]>([]);

  // Guide Me search & filter state
  const [guideSearch, setGuideSearch] = useState("");
  const [guideModule, setGuideModule] = useState<"All" | FeatureModule>("All");
  const [expandedFeatureId, setExpandedFeatureId] = useState<string | null>(null);

  // Interactive Walkthrough state
  const [activeWalkthrough, setActiveWalkthrough] = useState<WalkthroughDefinition | null>(null);
  const [stepIdx, setStepIdx] = useState(0);
  const [walkthroughCompleted, setWalkthroughCompleted] = useState<string | null>(null);

  // First-time Onboarding state
  const [showOnboarding, setShowOnboarding] = useState(false);

  const turnSeq = useRef(1);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const prevUserId = useRef<number | null>(null);

  // Mandatory security requirement (Section 15): wipe all sensitive assistant state when user signs out or changes!
  useEffect(() => {
    if (!user || prevUserId.current !== user.id) {
      setTurns([]);
      setInput("");
      setSuggestions([]);
      setDefaultPrompts([]);
      setGuideSearch("");
      setActiveWalkthrough(null);
      setWalkthroughCompleted(null);
      setOpen(false);
      setFullScreen(false);
      prevUserId.current = user?.id ?? null;

      if (user && !user.mustChangePassword) {
        try {
          const dismissed = localStorage.getItem(`${ONBOARDING_KEY_PREFIX}${user.id}`);
          if (dismissed !== "1") {
            setShowOnboarding(true);
          }
        } catch {
          // ignore storage restrictions
        }
      } else {
        setShowOnboarding(false);
      }
    }
  }, [user]);

  const dismissOnboarding = useCallback(() => {
    setShowOnboarding(false);
    if (user) {
      try {
        localStorage.setItem(`${ONBOARDING_KEY_PREFIX}${user.id}`, "1");
      } catch {
        // ignore
      }
    }
  }, [user]);

  const openOnboarding = useCallback(() => {
    setOpen(false);
    setShowOnboarding(true);
  }, []);

  const lastSuggestionsAt = useRef(0);
  const loadSuggestions = useCallback(
    async (force = false) => {
      if (!user || user.mustChangePassword) return;
      if (!force && Date.now() - lastSuggestionsAt.current < 45_000) return;
      lastSuggestionsAt.current = Date.now();
      try {
        const res = await get<{ suggestions: AssistantContextualSuggestion[]; prompts: string[] }>(
          "/assistant/suggestions",
        );
        setSuggestions(res.suggestions);
        setDefaultPrompts(res.prompts);
      } catch {
        // keep silent if offline or unauthenticated
      }
    },
    [user],
  );

  // Defer initial badge check slightly so primary page data loads first without contention
  useEffect(() => {
    const t = window.setTimeout(() => void loadSuggestions(false), 500);
    return () => window.clearTimeout(t);
  }, [loadSuggestions]);

  useEffect(() => {
    if (open) {
      void loadSuggestions(true);
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open, loadSuggestions]);

  // Keyboard shortcuts: Alt+A toggles assistant, Escape closes full-screen or panel
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "a") {
        e.preventDefault();
        setOpen((v) => !v);
      } else if (e.key === "Escape") {
        if (fullScreen) setFullScreen(false);
        else if (open) setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, fullScreen]);

  const askQuestion = useCallback(
    async (rawQ: string) => {
      const q = rawQ.trim();
      if (!q || !user) return;
      setOpen(true);
      setTab("ask");
      setBusy(true);
      const askedAt = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: true });
      try {
        const res = await post<AssistantResponse>("/assistant/query", { query: q });
        setTurns((prev) => [...prev, { id: turnSeq.current++, question: q, askedAt, response: res }]);
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) {
          setTurns((prev) => [
            ...prev,
            {
              id: turnSeq.current++,
              question: q,
              askedAt,
              response: {
                ok: false,
                kind: "permission_denied",
                intentId: "permission_denied",
                title: "Access restricted for your role",
                answer: e.message,
                sourceModule: "Role-Based Access Control",
                actions: [{ label: "Go to Dashboard", route: "/", variant: "secondary" }],
                relatedQuestions: defaultPrompts,
              },
            },
          ]);
        } else {
          setTurns((prev) => [
            ...prev,
            {
              id: turnSeq.current++,
              question: q,
              askedAt,
              response: {
                ok: false,
                kind: "fallback",
                intentId: "error",
                title: "Could not complete request",
                answer: (e as Error).message || "Please try again.",
                sourceModule: "Secure Data Assistant",
                actions: [],
              },
            },
          ]);
        }
      } finally {
        setBusy(false);
        setTimeout(() => scrollEndRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
      }
    },
    [user, defaultPrompts],
  );

  const startWalkthrough = useCallback(
    (id: string) => {
      if (!user) return;
      const wt = WALKTHROUGHS[id];
      if (!wt) return;
      if (!hasAllPermissions(user.role, wt.requiredPermissions)) {
        void askQuestion(`How do I ${wt.title.toLowerCase()}?`);
        return;
      }
      setShowOnboarding(false);
      setOpen(false);
      setFullScreen(false);
      setWalkthroughCompleted(null);
      setActiveWalkthrough(wt);
      setStepIdx(0);
      const firstRoute = wt.steps[0]?.route || wt.startRoute;
      if (`${loc.pathname}${loc.search}` !== firstRoute) {
        nav(firstRoute);
      }
    },
    [user, loc.pathname, loc.search, nav, askQuestion],
  );

  const handleAction = useCallback(
    (act: AssistantAction) => {
      if (act.walkthroughId) {
        startWalkthrough(act.walkthroughId);
        return;
      }
      if (act.followUpQuery) {
        void askQuestion(act.followUpQuery);
        return;
      }
      if (act.route) {
        setFullScreen(false);
        setOpen(false);
        nav(act.route);
      }
    },
    [startWalkthrough, askQuestion, nav],
  );

  const permittedFeatures = useMemo(() => (user ? getPermittedFeatures(user.role) : []), [user]);
  const filteredFeatures = useMemo(() => {
    const q = guideSearch.trim().toLowerCase();
    return permittedFeatures.filter((f) => {
      if (guideModule !== "All" && f.module !== guideModule) return false;
      if (!q) return true;
      return (
        f.title.toLowerCase().includes(q) ||
        f.summary.toLowerCase().includes(q) ||
        f.module.toLowerCase().includes(q) ||
        f.keywords.some((k) => k.toLowerCase().includes(q))
      );
    });
  }, [permittedFeatures, guideSearch, guideModule]);

  const quickNavActions = useMemo(() => {
    if (!user) return [];
    const list: { label: string; sub: string; route: string; walkthroughId?: string }[] = [];
    if (can("invoices.write")) {
      list.push({
        label: "Create New Invoice",
        sub: "Select website service, sessions, discount & print/PDF",
        route: "/invoices/new",
        walkthroughId: "create-invoice",
      });
    }
    if (can("patients.write")) {
      list.push({
        label: "Register New Patient",
        sub: "Open New Patient form with consent confirmation",
        route: "/patients?new=1",
        walkthroughId: "register-patient",
      });
    }
    if (can("detailed_bills.write")) {
      list.push({
        label: "Create Detailed Physiotherapy Bill",
        sub: "Date-wise insurance reimbursement statement & signature",
        route: "/detailed-bills/new",
        walkthroughId: "create-detailed-bill",
      });
    }
    if (can("payments.write")) {
      list.push({
        label: "Record Payment on Invoice",
        sub: "View unpaid/part-paid bills & issue receipt",
        route: "/invoices?status=outstanding",
        walkthroughId: "record-payment",
      });
    }
    if (can("appointments.write")) {
      list.push({
        label: "Schedule Clinic / Home Visit",
        sub: "Open appointment register & status controls",
        route: "/appointments",
        walkthroughId: "manage-appointments",
      });
    }
    if (can("inquiries.read")) {
      list.push({
        label: "Review Website Inquiries",
        sub: "Check synced inquiries & enroll new patients",
        route: "/inquiries",
        walkthroughId: "check-inquiries",
      });
    }
    if (can("reports.read")) {
      list.push({
        label: "Open Clinic Reports",
        sub: "Revenue, outstanding ageing, services & CSV/PDF export",
        route: "/reports",
        walkthroughId: "explore-reports",
      });
    }
    if (can("backups.manage")) {
      list.push({
        label: "Database Backups & Snapshots",
        sub: "Create snapshot or download external backup copy",
        route: "/settings?tab=backups",
        walkthroughId: "configure-backups",
      });
    }
    return list;
  }, [user, can]);

  const onSubmitAsk = (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || busy) return;
    const q = input;
    setInput("");
    void askQuestion(q);
  };

  // Hide desktop floating launcher if an active walkthrough is running or panel is already open
  const isEditorScreen =
    loc.pathname.startsWith("/invoices/new") ||
    loc.pathname.endsWith("/edit") ||
    loc.pathname.startsWith("/detailed-bills/") ||
    loc.pathname.startsWith("/receipts/");

  const ctxValue = useMemo<AssistantContextValue>(
    () => ({
      open,
      setOpen,
      tab,
      setTab,
      startWalkthrough,
      openOnboarding,
      askQuestion,
      suggestionCount: suggestions.length,
    }),
    [open, tab, startWalkthrough, openOnboarding, askQuestion, suggestions.length],
  );

  return (
    <AssistantCtx.Provider value={ctxValue}>
      {children}

      {/* Persistent Floating Assistant Launcher (Desktop, non-obstructing, excluded from print) */}
      {user && !user.mustChangePassword && !open && !activeWalkthrough && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open Secure Data Assistant (Alt+A)"
          data-guide-id="assistant-floating-btn"
          className={`no-print fixed z-30 items-center gap-2.5 rounded-full border border-teal-400/35 bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white shadow-xl transition hover:bg-navy-800 focus:ring-2 focus:ring-teal-500 focus:outline-none ${
            isEditorScreen ? "hidden xl:inline-flex xl:right-6 xl:bottom-6" : "hidden lg:inline-flex lg:right-6 lg:bottom-6"
          }`}
        >
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-400 opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-teal-400" />
          </span>
          <Sparkles className="h-4 w-4 text-teal-300" />
          <span>Secure Data Assistant</span>
          {suggestions.length > 0 && (
            <span className="rounded-full bg-teal-600 px-1.5 py-0.5 text-[11px] font-bold text-white">
              {suggestions.length}
            </span>
          )}
        </button>
      )}

      {/* Expandable Side Panel / Full-Screen Assistant */}
      {user && open && (
        <div
          className="no-print fixed inset-0 z-50 flex justify-end bg-navy-950/35 backdrop-blur-[1px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setFullScreen(false);
              setOpen(false);
            }
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={ASSISTANT_IDENTITY.name}
            className={`flex h-full flex-col bg-ivory text-navy-900 shadow-2xl transition-all ${
              fullScreen ? "w-full" : "w-full max-w-[460px] border-l border-line"
            }`}
          >
            {/* Assistant Branded Navy Header */}
            <div className="bg-navy-900 px-5 pt-4 pb-3.5 text-white">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-teal-600/25 text-teal-300 ring-1 ring-teal-400/30">
                      <ShieldCheck className="h-4 w-4" />
                    </span>
                    <h2 className="font-display text-lg leading-tight font-medium">{ASSISTANT_IDENTITY.name}</h2>
                  </div>
                  <p className="mt-1 text-xs text-white/75">{ASSISTANT_IDENTITY.subtitle}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setFullScreen((v) => !v)}
                    className="hidden rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white sm:inline-flex"
                    aria-label={fullScreen ? "Exit full screen" : "Full screen assistant"}
                    title={fullScreen ? "Compact side panel" : "Expand full screen"}
                  >
                    {fullScreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFullScreen(false);
                      setOpen(false);
                    }}
                    className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
                    aria-label="Close Secure Data Assistant"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Local Processing & Privacy Indicator */}
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-navy-800/90 px-2.5 py-1.5 text-[11px] text-teal-200">
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3 w-3 text-teal-400" />
                  {ASSISTANT_IDENTITY.privacyBadge}
                </span>
                <span className="text-white/55 capitalize">Role: {user.role}</span>
              </div>

              {/* 3 Primary Operating Mode Tabs */}
              <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl bg-navy-950/60 p-1" role="tablist">
                {(
                  [
                    { id: "ask", label: "Ask Clinic", icon: Database },
                    { id: "guide", label: "Guide Me", icon: BookOpen },
                    { id: "actions", label: "Quick Actions", icon: Zap },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === m.id}
                    onClick={() => setTab(m.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                      tab === m.id ? "bg-teal-600 text-white shadow-sm" : "text-white/70 hover:text-white"
                    }`}
                  >
                    <m.icon className="h-3.5 w-3.5" />
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Body Content */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5">
              <div className={fullScreen ? "mx-auto max-w-4xl" : ""}>
                {/* MODE A: ASK YOUR CLINIC */}
                {tab === "ask" && (
                  <div className="space-y-4">
                    {turns.length === 0 && (
                      <>
                        {suggestions.length > 0 && (
                          <div className="space-y-2">
                            <p className="text-[11px] font-semibold tracking-wider text-muted uppercase">
                              Live Clinic Status Shortcuts
                            </p>
                            <div className={`grid gap-2 ${fullScreen ? "sm:grid-cols-2" : ""}`}>
                              {suggestions.map((s) => (
                                <div
                                  key={s.id}
                                  className="rounded-xl border border-line bg-white p-3 shadow-xs"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs font-semibold text-navy-900">{s.title}</span>
                                    {s.badge && (
                                      <span
                                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                                          s.tone === "rose"
                                            ? "bg-rose-50 text-rose-700"
                                            : s.tone === "amber"
                                              ? "bg-amber-50 text-amber-800"
                                              : "bg-teal-50 text-teal-800"
                                        }`}
                                      >
                                        {s.badge}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 text-xs text-muted">{s.detail}</p>
                                  <div className="mt-2 flex flex-wrap gap-2">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFullScreen(false);
                                        setOpen(false);
                                        nav(s.route);
                                      }}
                                      className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800"
                                    >
                                      {s.actionLabel} <ArrowRight className="h-3 w-3" />
                                    </button>
                                    {s.query && (
                                      <button
                                        type="button"
                                        onClick={() => void askQuestion(s.query!)}
                                        className="text-xs text-muted hover:text-navy-900"
                                      >
                                        · Ask summary
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="rounded-2xl border border-line bg-white p-4">
                          <p className="text-xs font-semibold tracking-wider text-muted uppercase">
                            Suggested Questions ({user.role})
                          </p>
                          <div className="mt-2.5 flex flex-wrap gap-2">
                            {defaultPrompts.map((p) => (
                              <button
                                key={p}
                                type="button"
                                onClick={() => void askQuestion(p)}
                                className="rounded-xl border border-line bg-cream/70 px-3 py-1.5 text-left text-xs font-medium text-navy-900 transition hover:border-teal-500 hover:bg-teal-50/60"
                              >
                                {p}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => void askQuestion("Register a new patient")}
                              className="rounded-xl border border-line bg-cream/70 px-3 py-1.5 text-left text-xs font-medium text-navy-900 transition hover:border-teal-500 hover:bg-teal-50/60"
                            >
                              Register a new patient
                            </button>
                            <button
                              type="button"
                              onClick={() => void askQuestion("Create a new invoice")}
                              className="rounded-xl border border-line bg-cream/70 px-3 py-1.5 text-left text-xs font-medium text-navy-900 transition hover:border-teal-500 hover:bg-teal-50/60"
                            >
                              Create a new invoice
                            </button>
                          </div>
                        </div>
                      </>
                    )}

                    {turns.length > 0 && (
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-muted">
                          Session memory only · Cleared automatically on sign-out
                        </span>
                        <button
                          type="button"
                          onClick={() => setTurns([])}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-muted hover:bg-cream hover:text-navy-900"
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Clear chat
                        </button>
                      </div>
                    )}

                    {turns.map((turn) => (
                      <div key={turn.id} className="space-y-2.5">
                        {/* User bubble */}
                        <div className="flex justify-end">
                          <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-navy-900 px-3.5 py-2 text-sm text-white">
                            <p>{turn.question}</p>
                            <p className="mt-0.5 text-right text-[10px] text-white/55">{turn.askedAt}</p>
                          </div>
                        </div>

                        {/* Structured Assistant Card */}
                        <AssistantResponseCard response={turn.response} onAction={handleAction} />
                      </div>
                    ))}

                    {busy && (
                      <div className="rounded-2xl border border-line bg-white p-4 text-xs text-muted">
                        Checking authorised clinic records…
                      </div>
                    )}
                    <div ref={scrollEndRef} />
                  </div>
                )}

                {/* MODE B: GUIDE ME */}
                {tab === "guide" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-teal-200 bg-teal-50/70 p-3.5">
                      <div>
                        <p className="text-xs font-semibold text-teal-950">New to Namma Physio Billing?</p>
                        <p className="text-xs text-teal-900/80">
                          Launch the role-tailored welcome tour or pick any interactive step-by-step guide below.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={openOnboarding}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                      >
                        <Compass className="h-3.5 w-3.5" /> Restart Onboarding
                      </button>
                    </div>

                    <div className="relative">
                      <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-muted" />
                      <input
                        className="input pl-10 text-sm"
                        placeholder="Search help topics (e.g. discount, signature, reimbursement, sync)…"
                        value={guideSearch}
                        onChange={(e) => setGuideSearch(e.target.value)}
                        aria-label="Search software help topics"
                      />
                    </div>

                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {(
                        [
                          "All",
                          "Patients",
                          "Invoices",
                          "Payments & Receipts",
                          "Detailed Physiotherapy Bills",
                          "Appointments",
                          "Appointment Inquiries",
                          "Reports & Analytics",
                          "Settings, Backups & Privacy",
                        ] as const
                      ).map((mod) => (
                        <button
                          key={mod}
                          type="button"
                          onClick={() => setGuideModule(mod)}
                          className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                            guideModule === mod
                              ? "bg-navy-900 text-white"
                              : "border border-line bg-white text-muted hover:text-navy-900"
                          }`}
                        >
                          {mod}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-2.5">
                      {filteredFeatures.length === 0 ? (
                        <p className="rounded-xl border border-line bg-white p-4 text-center text-sm text-muted">
                          No help topics match &ldquo;{guideSearch}&rdquo; for your role.
                        </p>
                      ) : (
                        filteredFeatures.map((feat) => {
                          const expanded = expandedFeatureId === feat.id;
                          return (
                            <div key={feat.id} className="rounded-2xl border border-line bg-white p-4">
                              <button
                                type="button"
                                onClick={() => setExpandedFeatureId(expanded ? null : feat.id)}
                                className="flex w-full items-start justify-between gap-2 text-left"
                              >
                                <div>
                                  <span className="text-[11px] font-semibold text-teal-700 uppercase">
                                    {feat.module}
                                  </span>
                                  <h3 className="mt-0.5 text-sm font-semibold text-navy-900">{feat.title}</h3>
                                  <p className="mt-1 text-xs text-muted">{feat.summary}</p>
                                </div>
                                <ChevronDown
                                  className={`mt-1 h-4 w-4 shrink-0 text-muted transition ${expanded ? "rotate-180" : ""}`}
                                />
                              </button>

                              {expanded && (
                                <div className="mt-3 border-t border-line pt-3">
                                  <ol className="list-decimal space-y-1.5 pl-4 text-xs text-navy-900">
                                    {feat.steps.map((s, idx) => (
                                      <li key={idx}>{s}</li>
                                    ))}
                                  </ol>
                                  <div className="mt-3 flex flex-wrap gap-2">
                                    {feat.walkthroughId && (
                                      <button
                                        type="button"
                                        onClick={() => startWalkthrough(feat.walkthroughId!)}
                                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                                      >
                                        <Compass className="h-3.5 w-3.5" /> Start interactive guide
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFullScreen(false);
                                        setOpen(false);
                                        nav(feat.route);
                                      }}
                                      className="inline-flex items-center gap-1.5 rounded-xl border border-line bg-cream px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-ivory"
                                    >
                                      Take me there <ExternalLink className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* MODE C: QUICK ACTIONS */}
                {tab === "actions" && (
                  <div className="space-y-4">
                    <p className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs text-teal-950">
                      Quick Actions open the right form or filtered view for you — sensitive or financial records are{" "}
                      <strong>never</strong> saved or modified until you explicitly review and click confirm.
                    </p>

                    {suggestions.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-[11px] font-semibold tracking-wider text-muted uppercase">
                          Recommended Right Now
                        </p>
                        {suggestions.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setFullScreen(false);
                              setOpen(false);
                              nav(s.route);
                            }}
                            className="flex w-full items-center justify-between gap-3 rounded-2xl border border-line bg-white p-3.5 text-left transition hover:border-teal-500"
                          >
                            <div>
                              <p className="text-sm font-semibold text-navy-900">{s.title}</p>
                              <p className="mt-0.5 text-xs text-muted">{s.detail}</p>
                            </div>
                            <span className="shrink-0 rounded-xl bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-800">
                              {s.actionLabel}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-2">
                      <p className="text-[11px] font-semibold tracking-wider text-muted uppercase">
                        Daily Clinic Workflows
                      </p>
                      <div className={`grid gap-2.5 ${fullScreen ? "sm:grid-cols-2" : ""}`}>
                        {quickNavActions.map((qa) => (
                          <div key={qa.label} className="rounded-2xl border border-line bg-white p-3.5">
                            <p className="text-sm font-semibold text-navy-900">{qa.label}</p>
                            <p className="mt-0.5 text-xs text-muted">{qa.sub}</p>
                            <div className="mt-2.5 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setFullScreen(false);
                                  setOpen(false);
                                  nav(qa.route);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800"
                              >
                                Open <ArrowRight className="h-3 w-3" />
                              </button>
                              {qa.walkthroughId && (
                                <button
                                  type="button"
                                  onClick={() => startWalkthrough(qa.walkthroughId!)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50"
                                >
                                  <Compass className="h-3 w-3" /> Guide me
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Persistent Ask Input Bar & Attribution Footer */}
            <div className="border-t border-line bg-white px-4 pt-3 pb-3">
              <form onSubmit={onSubmitAsk} className={`flex gap-2 ${fullScreen ? "mx-auto max-w-4xl" : ""}`}>
                <input
                  ref={inputRef}
                  className="input flex-1 text-sm"
                  placeholder="Ask about clinic records or how to do something…"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  maxLength={400}
                  aria-label="Ask Secure Data Assistant"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-teal-700 disabled:opacity-45"
                  aria-label="Send question"
                >
                  <Send className="h-4 w-4" />
                </button>
              </form>
              <p className="mt-2 text-center text-[11px] text-muted">
                {ASSISTANT_IDENTITY.attribution} · Shortcut: <kbd className="rounded bg-cream px-1">Alt+A</kbd>
              </p>
            </div>
          </aside>
        </div>
      )}

      {/* Interactive Guided Walkthrough Overlay */}
      {user && activeWalkthrough && (
        <WalkthroughOverlay
          walkthrough={activeWalkthrough}
          stepIdx={stepIdx}
          onStepChange={(nextIdx) => {
            const targetStep = activeWalkthrough.steps[nextIdx];
            if (targetStep) {
              setStepIdx(nextIdx);
              if (`${loc.pathname}${loc.search}` !== targetStep.route) {
                nav(targetStep.route);
              }
            }
          }}
          onRestart={() => {
            setStepIdx(0);
            const first = activeWalkthrough.steps[0]?.route || activeWalkthrough.startRoute;
            if (`${loc.pathname}${loc.search}` !== first) nav(first);
          }}
          onFinish={() => {
            setWalkthroughCompleted(activeWalkthrough.completionMessage);
            setActiveWalkthrough(null);
          }}
          onExit={() => setActiveWalkthrough(null)}
        />
      )}

      {/* Completion Toast Banner for Walkthroughs */}
      {walkthroughCompleted && (
        <div className="no-print fixed bottom-20 left-1/2 z-50 w-[min(92vw,460px)] -translate-x-1/2 rounded-2xl border border-teal-300 bg-navy-900 p-4 text-white shadow-2xl lg:bottom-6">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-400" />
            <div className="flex-1 text-xs leading-relaxed">
              <p className="font-semibold text-teal-300">Guided Walkthrough Complete</p>
              <p className="mt-0.5 text-white/90">{walkthroughCompleted}</p>
            </div>
            <button
              type="button"
              onClick={() => setWalkthroughCompleted(null)}
              className="rounded p-1 text-white/60 hover:text-white"
              aria-label="Dismiss completion message"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* First-Time Onboarding Modal (Section 14) */}
      {user && !user.mustChangePassword && showOnboarding && (
        <OnboardingModal
          role={user.role}
          onSelectTopic={(walkthroughId) => {
            dismissOnboarding();
            startWalkthrough(walkthroughId);
          }}
          onOpenRoute={(route) => {
            dismissOnboarding();
            nav(route);
          }}
          onSkip={dismissOnboarding}
        />
      )}
    </AssistantCtx.Provider>
  );
}

function AssistantResponseCard({
  response,
  onAction,
}: {
  response: AssistantResponse;
  onAction: (act: AssistantAction) => void;
}) {
  const maxBar = useMemo(
    () => Math.max(1, ...(response.chart ?? []).map((c) => c.value)),
    [response.chart],
  );

  return (
    <div
      className={`rounded-2xl border p-4 shadow-xs ${
        response.kind === "permission_denied"
          ? "border-rose-200 bg-rose-50/70"
          : response.kind === "medical_boundary" || response.kind === "unsupported"
            ? "border-amber-200 bg-amber-50/60"
            : "border-line bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-navy-900">{response.title}</h3>
        <span className="rounded-full bg-cream px-2 py-0.5 text-[10px] font-semibold text-muted">
          {response.sourceModule}
        </span>
      </div>

      <p className="mt-1.5 text-xs leading-relaxed text-navy-900/90">{response.answer}</p>

      {/* Metrics Summary */}
      {response.metrics && response.metrics.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {response.metrics.map((m) => (
            <div key={m.label} className="rounded-xl border border-line bg-ivory p-2.5">
              <p className="text-[11px] text-muted">{m.label}</p>
              <p
                className={`num mt-0.5 text-sm font-semibold ${
                  m.tone === "teal"
                    ? "text-teal-700"
                    : m.tone === "rose"
                      ? "text-rose-700"
                      : m.tone === "amber"
                        ? "text-amber-800"
                        : "text-navy-900"
                }`}
              >
                {m.value}
              </p>
              {m.sublabel && <p className="text-[10px] text-muted">{m.sublabel}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Simple Horizontal Bar Chart */}
      {response.chart && response.chart.length > 0 && (
        <div className="mt-3 space-y-1.5 rounded-xl bg-cream/60 p-3">
          {response.chart.map((bar) => (
            <div key={bar.label} className="text-xs">
              <div className="flex justify-between gap-2">
                <span className="truncate font-medium text-navy-900">{bar.label}</span>
                <span className="num shrink-0 font-semibold text-navy-900">{bar.formatted}</span>
              </div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
                <div
                  className="h-full rounded-full bg-teal-600"
                  style={{ width: `${Math.max(4, Math.round((bar.value / maxBar) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Compact Data Table */}
      {response.table && response.table.rows.length > 0 && (
        <div className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-cream text-[11px] font-semibold text-muted">
              <tr>
                {response.table.headers.map((h, idx) => (
                  <th
                    key={h}
                    className={`px-2.5 py-2 ${response.table?.rightAlignCols?.includes(idx) ? "text-right" : ""}`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-white">
              {response.table.rows.map((r, rIdx) => (
                <tr key={rIdx}>
                  {r.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      className={`px-2.5 py-1.5 ${
                        response.table?.rightAlignCols?.includes(cIdx) ? "num text-right font-medium" : ""
                      }`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {response.table.caption && (
            <p className="border-t border-line bg-ivory px-2.5 py-1.5 text-[11px] text-muted">
              {response.table.caption}
            </p>
          )}
        </div>
      )}

      {/* Step-by-step Instructions */}
      {response.steps && response.steps.length > 0 && (
        <ol className="mt-3 list-decimal space-y-1 rounded-xl bg-cream/60 py-2.5 pr-3 pl-7 text-xs text-navy-900">
          {response.steps.map((s, idx) => (
            <li key={idx}>{s}</li>
          ))}
        </ol>
      )}

      {/* Disambiguation Picker */}
      {response.disambiguation && response.disambiguation.length > 0 && (
        <div className="mt-3 divide-y divide-line rounded-xl border border-line bg-ivory">
          {response.disambiguation.map((d) => (
            <div key={d.route} className="flex flex-wrap items-center justify-between gap-2 p-2.5 text-xs">
              <div>
                <p className="font-semibold text-navy-900">{d.label}</p>
                <p className="text-[11px] text-muted">{d.sublabel}</p>
              </div>
              <div className="flex gap-1.5">
                {d.followUpQuery && (
                  <button
                    type="button"
                    onClick={() => onAction({ label: "Summary", followUpQuery: d.followUpQuery })}
                    className="rounded-lg border border-line bg-white px-2.5 py-1 font-semibold text-navy-900 hover:bg-cream"
                  >
                    Summary
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onAction({ label: "Open", route: d.route })}
                  className="rounded-lg bg-teal-600 px-2.5 py-1 font-semibold text-white hover:bg-teal-700"
                >
                  Open
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Provenance & Freshness Metadata */}
      {(response.dateRange || response.freshness) && (
        <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
          {response.dateRange && <span>Period: {response.dateRange}</span>}
          {response.freshness && <span>{response.freshness}</span>}
        </div>
      )}

      {/* Action Buttons */}
      {response.actions.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {response.actions.map((act) => (
            <button
              key={act.label}
              type="button"
              onClick={() => onAction(act)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                act.variant === "primary"
                  ? "bg-teal-600 text-white hover:bg-teal-700"
                  : "border border-line bg-cream text-navy-900 hover:bg-ivory"
              }`}
            >
              {act.walkthroughId ? <Compass className="h-3.5 w-3.5" /> : null}
              {act.label}
              {!act.walkthroughId && act.route ? <ArrowRight className="h-3 w-3" /> : null}
            </button>
          ))}
        </div>
      )}

      {/* Related Questions */}
      {response.relatedQuestions && response.relatedQuestions.length > 0 && (
        <div className="mt-3 border-t border-line pt-2.5">
          <p className="text-[10px] font-semibold tracking-wider text-muted uppercase">Related questions</p>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {response.relatedQuestions.map((rq) => (
              <button
                key={rq}
                type="button"
                onClick={() => onAction({ label: rq, followUpQuery: rq })}
                className="rounded-lg bg-cream/80 px-2 py-1 text-[11px] text-navy-900 hover:bg-teal-50 hover:text-teal-800"
              >
                {rq}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function WalkthroughOverlay({
  walkthrough,
  stepIdx,
  onStepChange,
  onRestart,
  onFinish,
  onExit,
}: {
  walkthrough: WalkthroughDefinition;
  stepIdx: number;
  onStepChange: (idx: number) => void;
  onRestart: () => void;
  onFinish: () => void;
  onExit: () => void;
}) {
  const step = walkthrough.steps[stepIdx];
  const total = walkthrough.steps.length;
  const isLast = stepIdx >= total - 1;
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [missingTarget, setMissingTarget] = useState(false);

  useEffect(() => {
    if (!step) return;
    setRect(null);
    setMissingTarget(false);

    let cancelled = false;
    let currentEl: HTMLElement | null = null;
    let scrolledOnce = false;

    const measure = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(`[data-guide-id="${step.targetGuideId}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          currentEl = el;
          setMissingTarget(false);
          if (!scrolledOnce) {
            scrolledOnce = true;
            const outOfView = r.top < 72 || r.bottom > window.innerHeight - 140;
            if (outOfView) {
              el.scrollIntoView({ behavior: "smooth", block: "center" });
            }
          }
          setRect(el.getBoundingClientRect());
          return true;
        }
      }
      return false;
    };

    measure();
    const poll = window.setInterval(measure, 180);
    const missingTimer = window.setTimeout(() => {
      if (!currentEl && !cancelled) setMissingTarget(true);
    }, 1800);

    const onScrollResize = () => {
      if (currentEl) setRect(currentEl.getBoundingClientRect());
    };
    window.addEventListener("scroll", onScrollResize, true);
    window.addEventListener("resize", onScrollResize);

    // Auto-advance when user clicks a button target that triggers the next step
    const onDocClick = (ev: MouseEvent) => {
      if (!currentEl || isLast) return;
      if (currentEl.tagName === "BUTTON" && currentEl.contains(ev.target as Node)) {
        window.setTimeout(() => {
          if (!cancelled) onStepChange(stepIdx + 1);
        }, 260);
      }
    };
    document.addEventListener("click", onDocClick, true);

    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearTimeout(missingTimer);
      window.removeEventListener("scroll", onScrollResize, true);
      window.removeEventListener("resize", onScrollResize);
      document.removeEventListener("click", onDocClick, true);
    };
  }, [step, stepIdx, isLast, onStepChange]);

  if (!step) return null;

  return (
    <div className="no-print pointer-events-none fixed inset-0 z-50">
      {/* Non-blocking highlight ring around the real target element */}
      {rect && (
        <div
          className="pointer-events-none fixed rounded-2xl border-2 border-teal-500 ring-4 ring-teal-400/35 transition-all duration-150"
          style={{
            top: Math.max(4, rect.top - 6),
            left: Math.max(4, rect.left - 6),
            width: rect.width + 12,
            height: rect.height + 12,
          }}
        />
      )}

      {/* Docked Guided Card (bottom-left on desktop, above mobile tabbar on mobile) */}
      <div
        role="region"
        aria-label={`Interactive guide: ${walkthrough.title}`}
        className="pointer-events-auto fixed right-3 bottom-20 left-3 mx-auto max-w-md rounded-2xl border border-teal-400/40 bg-navy-900 p-4 text-white shadow-2xl lg:right-auto lg:bottom-6 lg:left-6"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-teal-300 uppercase">
            <Compass className="h-3.5 w-3.5" /> {walkthrough.title} · Step {stepIdx + 1} of {total}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onRestart}
              className="rounded p-1 text-white/65 hover:bg-white/10 hover:text-white"
              title="Restart guide"
              aria-label="Restart guide"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onExit}
              className="rounded p-1 text-white/65 hover:bg-white/10 hover:text-white"
              title="Exit guide"
              aria-label="Exit guide"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Step Progress Bar */}
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full bg-teal-400 transition-all"
            style={{ width: `${Math.round(((stepIdx + 1) / total) * 100)}%` }}
          />
        </div>

        <h4 className="mt-3 text-sm font-semibold text-white">{step.title}</h4>
        <p className="mt-1 text-xs leading-relaxed text-white/85">{step.instruction}</p>

        {missingTarget && (
          <p className="mt-2 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] text-teal-200">
            {step.optionalTarget
              ? "This optional control is hidden for the current view or role — click Next to continue."
              : "Open or scroll to the highlighted section on this page, or click Next to proceed."}
          </p>
        )}

        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-1.5">
            <button
              type="button"
              disabled={stepIdx === 0}
              onClick={() => onStepChange(stepIdx - 1)}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-35"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Previous
            </button>
            {!isLast && (
              <button
                type="button"
                onClick={() => onStepChange(stepIdx + 1)}
                className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/70 hover:bg-white/10 hover:text-white"
              >
                Skip
              </button>
            )}
          </div>

          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={onExit}
              className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-white/70 hover:bg-white/10 hover:text-white"
            >
              Exit guide
            </button>
            <button
              type="button"
              onClick={() => (isLast ? onFinish() : onStepChange(stepIdx + 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-500 px-3.5 py-1.5 text-xs font-semibold text-navy-950 hover:bg-teal-400"
            >
              {isLast ? "Finish guide" : "Next"} {!isLast && <ChevronRight className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function OnboardingModal({
  role,
  onSelectTopic,
  onOpenRoute,
  onSkip,
}: {
  role: Parameters<typeof getPermittedOnboardingTopics>[0];
  onSelectTopic: (walkthroughId: string) => void;
  onOpenRoute: (route: string) => void;
  onSkip: () => void;
}) {
  const topics = useMemo(() => getPermittedOnboardingTopics(role), [role]);

  return (
    <div
      className="no-print fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-navy-950/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to Namma Physio Billing"
    >
      <div className="w-full max-w-2xl overflow-hidden rounded-3xl border border-line bg-ivory shadow-2xl">
        <div className="bg-navy-900 px-6 py-5 text-white">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-teal-500/20 text-teal-300 ring-1 ring-teal-400/30">
                <HelpCircle className="h-5 w-5" />
              </span>
              <div>
                <p className="text-[11px] font-semibold tracking-wider text-teal-300 uppercase">
                  {ASSISTANT_IDENTITY.name} · {ASSISTANT_IDENTITY.attribution}
                </p>
                <h2 className="font-display text-xl font-medium">Welcome to Namma Physio Billing</h2>
              </div>
            </div>
            <button
              type="button"
              onClick={onSkip}
              className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
              aria-label="Skip onboarding"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-white/85">{ASSISTANT_IDENTITY.onboardingWelcome}</p>
        </div>

        <div className="p-6">
          <p className="mb-3 text-xs font-semibold tracking-wider text-muted uppercase">
            Choose an interactive guide for your role ({role})
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {topics.map((t) => (
              <div
                key={t.id}
                className="flex flex-col justify-between rounded-2xl border border-line bg-white p-4 transition hover:border-teal-500"
              >
                <div>
                  <h3 className="text-sm font-semibold text-navy-900">{t.title}</h3>
                  <p className="mt-1 text-xs text-muted">{t.description}</p>
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectTopic(t.walkthroughId)}
                    className="inline-flex items-center gap-1 rounded-xl bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    <Compass className="h-3.5 w-3.5" /> Guide me
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenRoute(t.route)}
                    className="rounded-xl border border-line bg-cream px-2.5 py-1.5 text-xs font-semibold text-navy-900 hover:bg-ivory"
                  >
                    Open
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-xs text-muted">
              You can reopen this tour anytime from <strong>Secure Data Assistant → Guide Me</strong>.
            </p>
            <button
              type="button"
              onClick={onSkip}
              className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800"
            >
              Skip for now
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
