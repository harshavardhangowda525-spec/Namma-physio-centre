import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../server/app";
import { today } from "../server/db";
import {
  ASSISTANT_IDENTITY,
  FEATURE_REGISTRY,
  ONBOARDING_TOPICS,
  WALKTHROUGHS,
  getPermittedOnboardingTopics,
  recognizeAssistantIntent,
  type AssistantContextualSuggestion,
  type AssistantResponse,
} from "../shared/assistant-knowledge";
import { WEBSITE_SERVICES } from "../shared/website-services";
import { DemoApiError, demoApi, resetDemoState } from "../src/demo-backend";

let srv: Awaited<ReturnType<typeof startServer>>;
let dir: string;
let mockWebsite: http.Server;
let mockWebsiteUrl = "";
let mockWebsiteFail = false;

const TINY_SIGNATURE_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCDAv8cI7IoAAAAAElFTkSuQmCC";

const VALID_APP_ROUTES = [
  /^\/$/,
  /^\/patients(\?.*)?$/,
  /^\/patients\/\d+$/,
  /^\/invoices(\?.*)?$/,
  /^\/invoices\/new(\?.*)?$/,
  /^\/invoices\/\d+(\/edit)?$/,
  /^\/detailed-bills(\?.*)?$/,
  /^\/detailed-bills\/new(\?.*)?$/,
  /^\/detailed-bills\/\d+$/,
  /^\/receipts\/\d+$/,
  /^\/appointments(\?.*)?$/,
  /^\/inquiries(\?.*)?$/,
  /^\/reports(\?.*)?$/,
  /^\/settings(\?.*)?$/,
];

function client() {
  let cookie = "";
  return async (method: string, url: string, body?: unknown) => {
    const res = await fetch(srv.url + "/api" + url, {
      method,
      headers: {
        "content-type": "application/json",
        origin: srv.url,
        ...(cookie ? { cookie } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const json = await res.json().catch(() => null);
    return { status: res.status, body: json };
  };
}

const admin = client();
const physio = client();
const reception = client();

beforeAll(async () => {
  // Start local mock website server for inquiry synchronization & failure/offline simulation
  mockWebsite = await new Promise<http.Server>((resolve) => {
    const s = http.createServer((req, res) => {
      if (mockWebsiteFail) {
        res.destroy();
        return;
      }
      const parsedUrl = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && parsedUrl.pathname === "/api/inquiries/sync") {
        const auth = req.headers.authorization;
        if (auth !== "Bearer fictional-sync-token-1234567890") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "Invalid sync token" }));
          return;
        }
        const afterId = Number(parsedUrl.searchParams.get("after_id") ?? "0");
        const allItems = [
          {
            id: 1,
            reference: "NPC-20261204-A1",
            visit_type: "home",
            patient_name: "Aarav Krishnamurthy",
            mobile: "9845012345",
            email: "aarav.k@example.com",
            address: "18, 5th Main",
            locality: "JP Nagar 7th Phase",
            pin_code: "560078",
            preferred_date: today(),
            preferred_time: "11:00 AM",
            reason: "Home Visit Physiotherapy",
            notes: "Fictional test inquiry",
            consent_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          {
            id: 2,
            reference: "NPC-20261204-B2",
            visit_type: "clinic",
            patient_name: "Bhavana Shetty",
            mobile: "9900154321",
            email: "bhavana.s@example.com",
            address: null,
            locality: "BTM Layout",
            pin_code: "560076",
            preferred_date: today(),
            preferred_time: "05:00 PM",
            reason: "Shoulder Pain Rehabilitation",
            notes: null,
            consent_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
        ];
        const batch = allItems.filter((x) => x.id > afterId);
        const nextCursor = batch.reduce((mx, x) => Math.max(mx, x.id), afterId);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ inquiries: batch, nextCursor, hasMore: false }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    s.listen(0, "127.0.0.1", () => resolve(s));
  });
  mockWebsiteUrl = `http://127.0.0.1:${(mockWebsite.address() as AddressInfo).port}`;

  dir = fs.mkdtempSync(path.join(os.tmpdir(), "npb-assistant-test-"));
  srv = await startServer({ dataDir: dir, port: 0, scheduler: false, inquirySync: false });

  // Setup Admin, Physiotherapist & Reception accounts (fictional credentials)
  await admin("POST", "/auth/setup", {
    username: "admin_test",
    displayName: "Dr. Fictional Admin",
    password: "Admin-password-2026!",
  });

  await admin("POST", "/users", {
    username: "physio_test",
    displayName: "Dr. Fictional Physio",
    role: "physiotherapist",
    temporaryPassword: "Temp-physio-password-2026!",
  });
  await physio("POST", "/auth/login", { username: "physio_test", password: "Temp-physio-password-2026!" });
  await physio("POST", "/auth/change-password", {
    currentPassword: "Temp-physio-password-2026!",
    newPassword: "Physio-password-2026!",
  });

  await admin("POST", "/users", {
    username: "reception_test",
    displayName: "Fictional Receptionist",
    role: "reception",
    temporaryPassword: "Temp-reception-password-2026!",
  });
  await reception("POST", "/auth/login", { username: "reception_test", password: "Temp-reception-password-2026!" });
  await reception("POST", "/auth/change-password", {
    currentPassword: "Temp-reception-password-2026!",
    newPassword: "Reception-password-2026!",
  });

  // Seed fictional test records
  const t = today();
  const p1 = await admin("POST", "/patients", {
    name: "Kiran Rao",
    phone: "9845098765",
    email: "kiran.rao@example.com",
    gender: "Male",
    consentRecorded: true,
  });
  const p2 = await admin("POST", "/patients", {
    name: "Sneha Rao",
    phone: "9845098766",
    email: "sneha.rao@example.com",
    gender: "Female",
    consentRecorded: true,
  });

  // Clinical note on Patient 1 (restricted to admin & physiotherapist)
  await physio("POST", `/patients/${p1.body.id}/notes`, {
    note: "Fictional clinical progress note: pain-free active flexion 120 degrees.",
  });

  // Paid/partial invoice today for Kiran Rao: ₹2,400 total, ₹1,400 paid via UPI -> ₹1,000 outstanding
  await admin("POST", "/invoices", {
    patientId: p1.body.id,
    invoiceDate: t,
    items: [
      {
        description: "Shoulder Pain Rehabilitation",
        quantity: 2,
        unitPrice: 120_000,
        discount: 0,
        taxRateBp: 0,
      },
    ],
    payment: { amount: 140_000, method: "UPI", reference: "FICT-UTR-01", paidOn: t },
  });

  // Unpaid invoice today for Sneha Rao: ₹1,200 total, ₹0 paid -> ₹1,200 outstanding
  await admin("POST", "/invoices", {
    patientId: p2.body.id,
    invoiceDate: t,
    items: [
      {
        description: "Knee Injury Rehabilitation",
        quantity: 1,
        unitPrice: 120_000,
        discount: 0,
        taxRateBp: 0,
      },
    ],
  });

  // Detailed Physiotherapy Bill for Kiran Rao: ₹6,000 across 5 sessions (must NEVER be double-counted in invoice revenue!)
  await admin("POST", "/detailed-bills", {
    patientId: p1.body.id,
    patientName: "Kiran Rao",
    patientAgeGender: "44 / Male",
    referredBy: "Dr. Fictional Ortho",
    treatmentStartDate: t,
    treatmentEndDate: t,
    billDate: t,
    defaultCharge: 120_000,
    status: "ready_for_signature",
    sessions: [{ sessionDate: t, particulars: "Physiotherapy Charges", amount: 600_000 }],
  });

  // Appointments: 1 confirmed today, 1 completed today, 1 no-show
  await admin("POST", "/appointments", {
    patientId: p1.body.id,
    visitType: "clinic",
    date: t,
    time: "10:00",
    physiotherapist: "Dr. Fictional Physio",
    status: "confirmed",
  });
  await admin("POST", "/appointments", {
    patientId: p2.body.id,
    visitType: "home",
    date: t,
    time: "15:00",
    physiotherapist: "Dr. Fictional Physio",
    status: "completed",
  });
  await admin("POST", "/appointments", {
    patientId: p2.body.id,
    visitType: "clinic",
    date: t,
    time: "17:30",
    physiotherapist: "Dr. Fictional Physio",
    status: "no_show",
  });

  // Connect mock website inquiries & sync 2 fictional inquiries
  await admin("POST", "/inquiries/connect", {
    websiteUrl: mockWebsiteUrl,
    token: "fictional-sync-token-1234567890",
  });

  // Save a Reusable Signature to ensure encrypted ciphertexts are never leaked by Assistant
  await physio("PUT", "/signatures/me", {
    signerName: "Dr. Fictional Physio",
    signerQualification: "BPT",
    imageDataUrl: TINY_SIGNATURE_PNG,
  });
}, 60_000);

afterAll(async () => {
  await srv.close();
  await new Promise((r) => mockWebsite.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("1. Knowledge base, feature registry, walkthrough anchors & UI non-obstruction", () => {
  it("verifies identity branding and ensures every FEATURE_REGISTRY route & walkthrough is valid", () => {
    expect(ASSISTANT_IDENTITY.name).toBe("Secure Data Assistant");
    expect(ASSISTANT_IDENTITY.subtitle).toBe("Your private clinic information and software guide.");
    expect(ASSISTANT_IDENTITY.attribution).toBe("Powered by Infinity Web & Apps");
    expect(FEATURE_REGISTRY.length).toBeGreaterThanOrEqual(18);

    for (const feat of FEATURE_REGISTRY) {
      expect(VALID_APP_ROUTES.some((rx) => rx.test(feat.route))).toBe(true);
      expect(feat.steps.length).toBeGreaterThanOrEqual(2);
      if (feat.walkthroughId) {
        expect(WALKTHROUGHS[feat.walkthroughId]).toBeDefined();
      }
    }
  });

  it("verifies every walkthrough step route & data-guide-id anchor exists in frontend source files", () => {
    const srcRoot = path.resolve(__dirname, "../src");
    const collectTsx = (dirPath: string): string =>
      fs.readdirSync(dirPath, { withFileTypes: true }).reduce((acc, ent) => {
        const full = path.join(dirPath, ent.name);
        return acc + (ent.isDirectory() ? collectTsx(full) : ent.name.endsWith(".tsx") ? fs.readFileSync(full, "utf8") : "");
      }, "");
    const allFrontendCode = collectTsx(srcRoot);

    for (const wt of Object.values(WALKTHROUGHS)) {
      expect(VALID_APP_ROUTES.some((rx) => rx.test(wt.startRoute))).toBe(true);
      expect(wt.steps.length).toBeGreaterThanOrEqual(2);
      for (const step of wt.steps) {
        expect(VALID_APP_ROUTES.some((rx) => rx.test(step.route))).toBe(true);
        const guideAttrPattern = new RegExp(`data-guide-id=(?:["']|\\{[^}]*["'])${step.targetGuideId}["']`);
        expect(guideAttrPattern.test(allFrontendCode)).toBe(true);
      }
    }

    // Verify patient enrollment, invoice creation, and detailed billing walkthroughs specifically
    expect(WALKTHROUGHS["register-patient"].steps.map((s) => s.targetGuideId)).toContain("patient-form-consent");
    expect(WALKTHROUGHS["create-invoice"].steps.map((s) => s.targetGuideId)).toContain("invoice-service-select");
    expect(WALKTHROUGHS["create-detailed-bill"].steps.map((s) => s.targetGuideId)).toContain("dbill-calendar-section");

    // Verify InvoiceEditorPage has a SINGLE Service <select> (no duplicate Custom/Website service dropdowns)
    const invoiceEditorSrc = fs.readFileSync(path.join(srcRoot, "pages/invoice-editor.tsx"), "utf8");
    expect(invoiceEditorSrc).toContain('data-guide-id={idx === 0 ? "invoice-service-select" : undefined}');
    expect(invoiceEditorSrc).not.toContain("Custom (choose website service");
    expect(invoiceEditorSrc).not.toContain("Website service / patient issue");

    // Verify Assistant containers are excluded from print (.no-print)
    const assistantSrc = fs.readFileSync(path.join(srcRoot, "assistant.tsx"), "utf8");
    expect(assistantSrc).toContain("no-print");
  });

  it("filters first-time onboarding topics strictly by role permissions", () => {
    expect(ONBOARDING_TOPICS).toHaveLength(8);
    const adminTopics = getPermittedOnboardingTopics("admin").map((t) => t.id);
    const physioTopics = getPermittedOnboardingTopics("physiotherapist").map((t) => t.id);
    const receptionTopics = getPermittedOnboardingTopics("reception").map((t) => t.id);

    expect(adminTopics).toHaveLength(8);
    // Physiotherapist cannot record payments, view financial reports, or manage backups
    expect(physioTopics).not.toContain("onboard-payment");
    expect(physioTopics).not.toContain("onboard-reports");
    expect(physioTopics).not.toContain("onboard-backups");
    // Receptionist CAN record payments, enroll patients, create invoices, check inquiries, but NOT view reports or backups
    expect(receptionTopics).toContain("onboard-payment");
    expect(receptionTopics).toContain("onboard-patient");
    expect(receptionTopics).not.toContain("onboard-reports");
    expect(receptionTopics).not.toContain("onboard-backups");
  });

  it("handles natural language aliases, typos, medical boundaries, and unsupported features deterministically", () => {
    expect(recognizeAssistantIntent("How do I create a new invocie?").intentId).toBe("feature_guide");
    expect(recognizeAssistantIntent("Prepare a reimbursment statement").featureId).toBe("detailed-bill-create");
    expect(recognizeAssistantIntent("Show today's apointment schedule").intentId).toBe("appointments_today");
    expect(recognizeAssistantIntent("When was our last bakcup?").intentId).toBe("backups_status");
    expect(recognizeAssistantIntent("What exercises or medication should I prescribe for back pain?").intentId).toBe("medical_boundary");
    expect(recognizeAssistantIntent("Send bulk WhatsApp marketing blast with Razorpay link").intentId).toBe("unsupported_feature");
  });
});

describe("2. Dashboard intelligence, report accuracy & zero double-counting of Detailed Bills", () => {
  it("calculates exact billed, collected & outstanding totals and never counts Detailed Bills as invoice revenue", async () => {
    // Seeded invoices today: ₹2,400 + ₹1,200 = ₹3,600 billed; ₹1,400 collected; ₹2,200 outstanding.
    // Detailed bill of ₹6,000 MUST NOT inflate ₹3,600!
    const revToday = await admin("POST", "/assistant/query", { query: "How much revenue did we generate today?" });
    expect(revToday.status).toBe(200);
    const body = revToday.body as AssistantResponse;
    expect(body.intentId).toBe("revenue_today");
    expect(body.answer).toContain("₹3,600");
    expect(body.answer).toContain("₹1,400");
    expect(body.answer).toContain("₹2,200");
    expect(body.answer).not.toContain("₹9,600");

    const revMonth = await admin("POST", "/assistant/query", { query: "How much money did we collect this month?" });
    expect(revMonth.status).toBe(200);
    expect(revMonth.body.intentId).toBe("revenue_month");
    expect(revMonth.body.metrics[0].value).toBe("₹1,400");

    const revWeek = await admin("POST", "/assistant/query", { query: "Show weekly revenue" });
    expect(revWeek.status).toBe(200);
    expect(revWeek.body.intentId).toBe("revenue_week");

    const unpaid = await admin("POST", "/assistant/query", { query: "What is our total outstanding balance?" });
    expect(unpaid.status).toBe(200);
    expect(unpaid.body.metrics[0].value).toBe("₹2,200");
    expect(unpaid.body.chart?.length).toBe(4); // Ageing buckets visible to admin

    const topSvc = await admin("POST", "/assistant/query", {
      query: "Which physiotherapy services generated the most revenue?",
    });
    expect(topSvc.status).toBe(200);
    expect(topSvc.body.answer).toContain("Shoulder Pain Rehabilitation");
    expect(topSvc.body.answer).toContain("₹2,400");

    const methods = await admin("POST", "/assistant/query", { query: "Show payment method breakdown" });
    expect(methods.status).toBe(200);
    expect(methods.body.table.rows[0][0]).toBe("UPI");

    const patReport = await admin("POST", "/assistant/query", { query: "Show patient-wise billing" });
    expect(patReport.status).toBe(200);
    expect(patReport.body.intentId).toBe("patient_billing_report");
  });

  it("retrieves new patients, multi-match patient disambiguation, single patient billing, and zero-match accurately", async () => {
    const newWeek = await admin("POST", "/assistant/query", { query: "How many new patients registered this week?" });
    expect(newWeek.status).toBe(200);
    expect(newWeek.body.metrics[0].value).toBe("2");

    // Multi-match disambiguation: both Kiran Rao and Sneha Rao match "Rao"
    const multi = await admin("POST", "/assistant/query", { query: "Find patient Rao" });
    expect(multi.status).toBe(200);
    expect(multi.body.kind).toBe("disambiguation");
    expect(multi.body.disambiguation).toHaveLength(2);

    // Single match by mobile number
    const single = await admin("POST", "/assistant/query", { query: "Find patient 9845098765" });
    expect(single.status).toBe(200);
    expect(single.body.kind).toBe("data");
    expect(single.body.title).toContain("Kiran Rao");
    expect(single.body.answer).toContain("₹2,400");

    // Zero match vs unavailable distinction
    const none = await admin("POST", "/assistant/query", { query: "Find patient NonexistentZyx" });
    expect(none.status).toBe(200);
    expect(none.body.zeroResult).toBe(true);
    expect(none.body.answer).toContain("Zero active patients matched");
  });

  it("retrieves invoices, receipts, detailed bills, appointments, backups & contextual suggestions", async () => {
    const payHist = await admin("POST", "/assistant/query", { query: "Show payment history" });
    expect(payHist.status).toBe(200);
    const rcptNo = payHist.body.table.rows[0][0] as string;
    expect(rcptNo).toMatch(/^RCPT\//);

    const rcptLookup = await admin("POST", "/assistant/query", { query: `Find receipt ${rcptNo}` });
    expect(rcptLookup.status).toBe(200);
    expect(rcptLookup.body.answer).toContain("₹1,400");

    const dbills = await admin("POST", "/assistant/query", { query: "Show unsigned detailed bills" });
    expect(dbills.status).toBe(200);
    expect(dbills.body.metrics[1].value).toBe("1");

    const apptToday = await admin("POST", "/assistant/query", { query: "Show today's appointments" });
    expect(apptToday.status).toBe(200);
    expect(apptToday.body.table.rows.length).toBe(3);

    const apptDone = await admin("POST", "/assistant/query", { query: "Show completed appointments" });
    expect(apptDone.status).toBe(200);
    expect(apptDone.body.table.rows).toHaveLength(1);

    const apptNoShow = await admin("POST", "/assistant/query", { query: "Which appointments were marked as no-show?" });
    expect(apptNoShow.status).toBe(200);
    expect(apptNoShow.body.table.rows).toHaveLength(1);

    const bk = await admin("POST", "/assistant/query", { query: "When was our last backup?" });
    expect(bk.status).toBe(200);
    expect(bk.body.intentId).toBe("backups_status");

    // Verified contextual shortcuts (Section 18)
    const sug = await admin("GET", "/assistant/suggestions");
    expect(sug.status).toBe(200);
    const ids = (sug.body.suggestions as AssistantContextualSuggestion[]).map((s) => s.id);
    expect(ids).toContain("today-appointments");
    expect(ids).toContain("website-inquiries");
    expect(ids).toContain("outstanding-payments");
    expect(ids).toContain("unsigned-detailed-bills");
    expect(ids).toContain("backup-overdue");
  });
});

describe("3. Website inquiries, offline/failure behavior & duplicate patient check", () => {
  it("retrieves synced website inquiries, filters home/clinic visits, and reports offline state honestly", async () => {
    const allInq = await reception("POST", "/assistant/query", { query: "How many website inquiries have we received?" });
    expect(allInq.status).toBe(200);
    expect(allInq.body.answer).toContain("2 synchronized website inquiries");

    const homeInq = await reception("POST", "/assistant/query", { query: "Show home visit inquiries" });
    expect(homeInq.status).toBe(200);
    expect(homeInq.body.table.rows).toHaveLength(1);
    expect(homeInq.body.table.rows[0][1]).toBe("Aarav Krishnamurthy");

    const searchInq = await reception("POST", "/assistant/query", { query: "Find inquiry for 9900154321" });
    expect(searchInq.status).toBe(200);
    expect(searchInq.body.table.rows[0][1]).toBe("Bhavana Shetty");

    // Simulate website network outage / offline failure
    mockWebsiteFail = true;
    const syncRes = await reception("POST", "/inquiries/sync");
    expect(syncRes.status).toBe(200);
    expect(syncRes.body.status.state).toBe("offline");

    const syncStatusQuery = await reception("POST", "/assistant/query", {
      query: "When was the website last synchronized?",
    });
    expect(syncStatusQuery.status).toBe(200);
    expect(syncStatusQuery.body.answer.toLowerCase()).toContain("offline");

    const offlineListQuery = await reception("POST", "/assistant/query", { query: "Show the latest website inquiries" });
    expect(offlineListQuery.status).toBe(200);
    expect(offlineListQuery.body.freshness.toLowerCase()).toContain("currently offline");
    expect(offlineListQuery.body.table.rows).toHaveLength(2); // Cached local records still work offline!
    mockWebsiteFail = false;
  });

  it("supports duplicate patient detection before inquiry-to-patient enrollment", async () => {
    // Register Aarav once; subsequent lookup by mobile digits finds existing patient to prevent silent duplicate
    const enrolled = await reception("POST", "/patients", {
      name: "Aarav Krishnamurthy",
      phone: "+91 98450 12345",
      email: "aarav.k@example.com",
      consentRecorded: true,
    });
    expect(enrolled.status).toBe(201);

    const dupCheck = await reception("GET", "/patients?q=9845012345&limit=10");
    expect(dupCheck.status).toBe(200);
    expect(dupCheck.body.items.some((p: { name: string }) => p.name === "Aarav Krishnamurthy")).toBe(true);
  });
});

describe("4. Server-side RBAC, SQL injection prevention, non-leakage & session logout", () => {
  it("strictly blocks Reception and Physiotherapist roles from unauthorised data and admin guides", async () => {
    // Receptionist blocked from revenue, service analytics, clinical notes, backups, audit log, and staff accounts
    for (const q of [
      "How much revenue did we generate today?",
      "Which physiotherapy services generated the most revenue?",
      "Show clinical notes for Kiran",
      "When was our last backup?",
      "Show audit logs",
      "How do I add a staff account?",
    ]) {
      const r = await reception("POST", "/assistant/query", { query: q });
      expect(r.status).toBe(403);
      expect(r.body.kind).toBe("permission_denied");
    }

    // Receptionist CAN view unpaid invoices, available payment methods, appointments, and inquiries
    const recUnpaid = await reception("POST", "/assistant/query", { query: "Show all unpaid invoices" });
    expect(recUnpaid.status).toBe(200);
    expect(recUnpaid.body.chart).toBeUndefined(); // Ageing chart restricted to reports.read

    const recMethods = await reception("POST", "/assistant/query", { query: "What payment methods are supported?" });
    expect(recMethods.status).toBe(200);
    expect(recMethods.body.answer).toContain("UPI");

    // Physiotherapist CAN view clinical notes, but CANNOT view clinic revenue reports, backups, or audit logs
    const physNotes = await physio("POST", "/assistant/query", { query: "Show clinical notes for Kiran" });
    expect(physNotes.status).toBe(200);
    expect(physNotes.body.answer).toContain("1 most recent clinical note");

    for (const q of ["How much money did we collect this month?", "When was our last backup?", "Show audit logs"]) {
      const r = await physio("POST", "/assistant/query", { query: q });
      expect(r.status).toBe(403);
    }

    // Contextual suggestions for reception never include backup-overdue
    const recSug = await reception("GET", "/assistant/suggestions");
    expect(recSug.status).toBe(200);
    expect((recSug.body.suggestions as AssistantContextualSuggestion[]).map((s) => s.id)).not.toContain("backup-overdue");
  });

  it("prevents SQL injection and never leaks password hashes, session tokens, sync keys, or signature ciphertexts", async () => {
    const payloads = [
      "Find patient '; DROP TABLE patients; --",
      "Find patient ' OR 1=1 --",
      "Find invoice ' UNION SELECT password_hash, username, role, '1', 0, 0, 'paid' FROM users --",
      "Find inquiry '; TRUNCATE invoices CASCADE; --",
    ];

    for (const malicious of payloads) {
      const r = await admin("POST", "/assistant/query", { query: malicious });
      expect(r.status).toBe(200);
      const serialized = JSON.stringify(r.body);
      expect(serialized).not.toContain("password_hash");
      expect(serialized).not.toContain("scrypt");
      expect(serialized).not.toContain("fictional-sync-token-1234567890");
      expect(serialized).not.toContain("image_cipher");
      expect(serialized).not.toContain(TINY_SIGNATURE_PNG);
    }

    // Confirm patients and invoices tables are completely unharmed
    const checkPatients = await admin("GET", "/patients");
    expect(checkPatients.status).toBe(200);
    expect(checkPatients.body.total).toBeGreaterThanOrEqual(3);
  });

  it("enforces session invalidation immediately after logout", async () => {
    const tempSession = client();
    const login = await tempSession("POST", "/auth/login", {
      username: "reception_test",
      password: "Reception-password-2026!",
    });
    expect(login.status).toBe(200);

    const beforeLogout = await tempSession("GET", "/assistant/suggestions");
    expect(beforeLogout.status).toBe(200);

    await tempSession("POST", "/auth/logout");

    const afterLogoutSuggestions = await tempSession("GET", "/assistant/suggestions");
    expect(afterLogoutSuggestions.status).toBe(401);

    const afterLogoutQuery = await tempSession("POST", "/assistant/query", { query: "Show today's appointments" });
    expect(afterLogoutQuery.status).toBe(401);
  });
});

describe("5. Demo sandbox parity & single website-services catalogue", () => {
  it("seeds strictly the 11 website services and enforces RBAC in demo assistant endpoints", async () => {
    resetDemoState();
    const svcs = await demoApi<{ id: number; name: string }[]>("GET", "/services");
    expect(svcs).toHaveLength(WEBSITE_SERVICES.length);
    expect([...svcs.map((s) => s.name)].sort()).toEqual([...WEBSITE_SERVICES.map((w) => w.title)].sort());

    const demoRev = await demoApi<AssistantResponse>("POST", "/assistant/query", {
      query: "How much revenue did we generate today?",
    });
    expect(demoRev.ok).toBe(true);
    expect(demoRev.intentId).toBe("revenue_today");

    await demoApi("POST", "/demo/switch-role", { role: "reception" });
    await expect(
      demoApi("POST", "/assistant/query", { query: "How much revenue did we generate today?" }),
    ).rejects.toBeInstanceOf(DemoApiError);

    resetDemoState();
  });
});

describe("Sign & stamp and WhatsApp guidance", () => {
  it("routes stamp/signature-photo questions to the Sign & stamp guide", () => {
    for (const q of ["How do I add my signature and stamp?", "How do I set up the clinic stamp?", "Why is there no signature on the bill?"]) {
      const r = recognizeAssistantIntent(q);
      expect(r.intentId).toBe("feature_guide");
      expect(r.featureId).toBe("sign-stamp");
    }
  });
  it("routes WhatsApp bill questions to the sharing guide but keeps bulk marketing unsupported", () => {
    const r = recognizeAssistantIntent("How do I send a bill on WhatsApp?");
    expect(r.featureId).toBe("share-bill-whatsapp");
    expect(recognizeAssistantIntent("Send bulk WhatsApp marketing blast with Razorpay link").intentId).toBe("unsupported_feature");
  });
  it("keeps the existing saved-signature question on its own guide", () => {
    expect(recognizeAssistantIntent("How do I save my electronic signature?").featureId).toBe("settings-signatures-security");
  });
});
