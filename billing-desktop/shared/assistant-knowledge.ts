import { can, type Permission, type Role } from "./types";

export const ASSISTANT_IDENTITY = {
  name: "Secure Data Assistant",
  subtitle: "Your private clinic information and software guide.",
  attribution: "Powered by Infinity Web & Apps",
  privacyBadge: "Local clinic processing · No external AI APIs",
  onboardingWelcome:
    "Welcome to Namma Physio Billing. I'm your Secure Data Assistant. I can help you understand your clinic software, retrieve information and guide you through your daily tasks.",
} as const;

export type AssistantAction = {
  label: string;
  route?: string;
  walkthroughId?: string;
  followUpQuery?: string;
  variant?: "primary" | "secondary";
};

export type AssistantMetric = {
  label: string;
  value: string;
  sublabel?: string;
  tone?: "default" | "teal" | "rose" | "amber";
};

export type AssistantTable = {
  headers: string[];
  rows: (string | number)[][];
  rightAlignCols?: number[];
  caption?: string;
};

export type AssistantChartBar = {
  label: string;
  value: number;
  formatted: string;
};

export type AssistantDisambiguation = {
  label: string;
  sublabel: string;
  route: string;
  followUpQuery?: string;
};

export type AssistantResponse = {
  ok: boolean;
  kind:
    | "data"
    | "guide"
    | "permission_denied"
    | "disambiguation"
    | "unsupported"
    | "medical_boundary"
    | "fallback";
  intentId: string;
  title: string;
  answer: string;
  steps?: string[];
  dateRange?: string;
  sourceModule: string;
  freshness?: string;
  zeroResult?: boolean;
  metrics?: AssistantMetric[];
  table?: AssistantTable;
  chart?: AssistantChartBar[];
  disambiguation?: AssistantDisambiguation[];
  actions: AssistantAction[];
  relatedQuestions?: string[];
};

export type AssistantContextualSuggestion = {
  id: string;
  title: string;
  detail: string;
  badge?: string;
  tone: "teal" | "amber" | "rose" | "navy";
  actionLabel: string;
  route: string;
  query?: string;
};

export type FeatureModule =
  | "Dashboard"
  | "Patients"
  | "Invoices"
  | "Payments & Receipts"
  | "Detailed Physiotherapy Bills"
  | "Appointments"
  | "Appointment Inquiries"
  | "Reports & Analytics"
  | "Settings, Backups & Privacy";

export type FeatureRegistryItem = {
  id: string;
  title: string;
  module: FeatureModule;
  route: string;
  requiredPermissions: Permission[];
  summary: string;
  steps: string[];
  keywords: string[];
  walkthroughId?: string;
  sampleQuestions: string[];
};

export type WalkthroughStep = {
  id: string;
  route: string;
  targetGuideId: string;
  title: string;
  instruction: string;
  advanceHint?: string;
  optionalTarget?: boolean;
};

export type WalkthroughDefinition = {
  id: string;
  title: string;
  subtitle: string;
  module: FeatureModule;
  requiredPermissions: Permission[];
  startRoute: string;
  completionMessage: string;
  steps: WalkthroughStep[];
};

export type OnboardingTopic = {
  id: string;
  title: string;
  description: string;
  requiredPermissions: Permission[];
  walkthroughId: string;
  route: string;
};

export const FEATURE_REGISTRY: readonly FeatureRegistryItem[] = [
  {
    id: "dashboard-overview",
    title: "Clinic Dashboard & Daily Snapshot",
    module: "Dashboard",
    route: "/",
    requiredPermissions: [],
    summary:
      "Displays today's scheduled physiotherapy sessions, quick actions, and (for Administrator accounts) collected revenue, outstanding balances, and a 12-month collection chart.",
    steps: [
      "Open Dashboard from the left navigation or mobile bottom bar.",
      "Review Today's schedule to check upcoming clinic and home-visit sessions.",
      "Use New invoice or New patient at the top right to start daily workflows.",
      "Administrators can also review Today's collections, This month, Outstanding balance, and Recent transactions.",
    ],
    keywords: ["dashboard", "home", "overview", "summary", "snapshot", "daily", "collections", "kpi"],
    sampleQuestions: [
      "How much revenue did we generate today?",
      "How much money did we collect this month?",
      "How many appointments are scheduled today?",
    ],
  },
  {
    id: "patient-register",
    title: "Register / Enroll a New Patient",
    module: "Patients",
    route: "/patients?new=1",
    requiredPermissions: ["patients.write"],
    summary:
      "Creates a permanent clinic patient record with an automatic NPC-P-XXXXX patient ID, contact details, emergency contact, administrative notes, and recorded storage consent.",
    steps: [
      "Navigate to Patients and click New patient (or register inline directly inside New invoice).",
      "Enter the patient's Full name and 10-digit Mobile number.",
      "Optionally fill Email, Gender, Date of birth, Address, Emergency contact, and non-clinical Administrative notes.",
      "Confirm that the patient has consented to storing their details for treatment and billing.",
      "Click Create patient and wait for confirmation that the record was saved.",
    ],
    keywords: ["register", "enroll", "enrol", "new patient", "add patient", "create patient", "onboarding", "consent"],
    walkthroughId: "register-patient",
    sampleQuestions: ["Register a new patient", "How do I enroll a patient?"],
  },
  {
    id: "patient-search-profile",
    title: "Find Patient, Billing History & Session Statement",
    module: "Patients",
    route: "/patients",
    requiredPermissions: ["patients.read"],
    summary:
      "Searches existing patients by name, mobile number, or NPC-P ID, and opens their complete profile with billed/paid/due totals, invoices, receipts, and completed session statements.",
    steps: [
      "Open Patients from the sidebar.",
      "Type the patient's name, mobile number, or patient ID in the search bar.",
      "Click the matching patient row to open their profile.",
      "Use Billing history to open invoices/receipts, or Sessions & appointments to sign and download a Treatment Session Statement PDF.",
    ],
    keywords: ["find patient", "search patient", "patient profile", "patient billing history", "session statement", "lookup patient"],
    sampleQuestions: ["Find an existing patient", "Show a patient's billing history"],
  },
  {
    id: "patient-clinical-notes",
    title: "Treatment & Clinical Notes (Restricted)",
    module: "Patients",
    route: "/patients",
    requiredPermissions: ["clinical.read"],
    summary:
      "Stores confidential physiotherapy assessment and treatment notes on a patient's record. Restricted strictly to Administrator and Physiotherapist roles, with every view recorded in the audit log.",
    steps: [
      "Open Patients and select the patient's profile.",
      "Click the Treatment & clinical notes tab (visible only to Administrators and Physiotherapists).",
      "Type the clinical progress or assessment note and click Add note.",
    ],
    keywords: ["clinical notes", "treatment notes", "progress notes", "soap", "assessment notes", "restricted notes"],
    sampleQuestions: ["How do I add clinical treatment notes?", "Who can view clinical notes?"],
  },
  {
    id: "patient-export-privacy",
    title: "Patient Data Export & Anonymisation",
    module: "Patients",
    route: "/patients",
    requiredPermissions: ["patients.delete"],
    summary:
      "Exports a patient's full record as JSON for data-access requests, or permanently deletes/anonymises personal identifiers while preserving statutory invoice totals.",
    steps: [
      "Open the patient's profile in Patients as an Administrator.",
      "Under Data rights (admin) on the left panel, click Export patient data to download their JSON archive.",
      "To erase personal data, click Delete / anonymise, enter an audit reason (minimum 5 characters), and confirm.",
    ],
    keywords: ["export patient", "anonymise", "anonymize", "delete patient", "erasure", "gdpr", "dpdp", "data rights"],
    sampleQuestions: ["How do I export a patient's data?", "How do I anonymise or delete a patient record?"],
  },
  {
    id: "invoice-create",
    title: "Create a Physiotherapy Invoice",
    module: "Invoices",
    route: "/invoices/new",
    requiredPermissions: ["invoices.write"],
    summary:
      "Creates numbered clinic invoices using the official website physiotherapy services list, calculates session totals and discounts in integer paise, and optionally records immediate payment.",
    steps: [
      "Open Invoices and click New invoice (or click + New patient right inside the Patient field for walk-ins).",
      "Select an existing patient or enter a new walk-in patient's name and mobile.",
      "Choose the physiotherapy service from the single Service dropdown.",
      "Enter Sessions / qty, verify Unit price, and optionally apply a ₹ or % Discount.",
      "If payment is received immediately (Admin/Reception), check Record payment now and choose Cash, UPI, Card, or Bank transfer.",
      "Review the Summary card and click Create invoice, then Print or Download PDF.",
    ],
    keywords: [
      "create invoice",
      "new invoice",
      "generate bill",
      "add sessions",
      "discount",
      "service selector",
      "walk-in billing",
      "gst",
      "tax",
    ],
    walkthroughId: "create-invoice",
    sampleQuestions: [
      "Create a new invoice",
      "How do I add physiotherapy sessions?",
      "How do I apply a discount?",
    ],
  },
  {
    id: "invoice-edit-void",
    title: "View, Print, Edit or Void an Invoice",
    module: "Invoices",
    route: "/invoices",
    requiredPermissions: ["invoices.read"],
    summary:
      "Allows viewing, printing, or downloading signed PDF invoices. Unpaid invoices with zero payments can be edited; invoices with payments are locked and can only be voided by an Administrator with an audit reason.",
    steps: [
      "Open Invoices and search by invoice number (e.g. NPC/2026-27/0001) or patient name.",
      "Click the invoice row to open the full invoice preview.",
      "Use Print or Download PDF at the top right (Physiotherapists/Admins can also attach an electronic signature first).",
      "To correct an unpaid invoice before any payment is recorded, click Edit.",
      "If a paid/partial invoice must be cancelled, an Administrator can click Void, enter a mandatory reason, and confirm.",
    ],
    keywords: ["edit invoice", "correct invoice", "void invoice", "print bill", "download invoice pdf", "find invoice"],
    sampleQuestions: [
      "How do I download or print a bill?",
      "How do I correct an existing invoice?",
      "Find a particular invoice",
    ],
  },
  {
    id: "payment-record",
    title: "Record Payment & Issue Receipt",
    module: "Payments & Receipts",
    route: "/invoices?status=outstanding",
    requiredPermissions: ["payments.write"],
    summary:
      "Records full or partial payments against unpaid/partially paid invoices using configured payment methods (Cash, UPI, Card, Bank transfer) and generates numbered RCPT receipts.",
    steps: [
      "Open Invoices and click the Outstanding filter tab to view unpaid and part-paid bills.",
      "Click the invoice you want to settle.",
      "Click Record payment at the top right.",
      "Enter the Amount received (full balance or partial payment), select Payment method, and add an optional UPI/UTR reference.",
      "Click Save payment to update the balance and generate a printable receipt.",
    ],
    keywords: ["record payment", "collect payment", "partial payment", "upi", "cash", "receipt", "settle bill", "mark paid"],
    walkthroughId: "record-payment",
    sampleQuestions: [
      "How do I record a payment?",
      "How do I view or print a payment receipt?",
      "What payment methods are supported?",
    ],
  },
  {
    id: "outstanding-balances",
    title: "Track Unpaid & Partially Paid Invoices",
    module: "Payments & Receipts",
    route: "/invoices?status=outstanding",
    requiredPermissions: ["invoices.read"],
    summary:
      "Lists every unpaid and partially paid invoice with its exact outstanding balance so reception and clinic administrators can follow up accurately.",
    steps: [
      "Go to Invoices and select the Outstanding filter pill.",
      "Review the Total, Paid, and Outstanding columns for each open invoice.",
      "Administrators can also open Reports → Outstanding payments for 0–30, 31–60, 61–90, and 90+ day ageing buckets.",
    ],
    keywords: ["outstanding", "unpaid", "due", "pending payment", "balance", "partially paid", "part-paid"],
    sampleQuestions: ["Show all unpaid invoices", "What is our total outstanding balance?"],
  },
  {
    id: "detailed-bill-create",
    title: "Create Detailed Physiotherapy Bill (Insurance Reimbursement)",
    module: "Detailed Physiotherapy Bills",
    route: "/detailed-bills/new",
    requiredPermissions: ["detailed_bills.write"],
    summary:
      "Prepares date-wise physiotherapy treatment statements with individual session dates, treatment particulars, automatic totals, and Indian Rupee amount-in-words for insurance reimbursement in under 5 minutes.",
    steps: [
      "Open Detailed Bills in the sidebar and click New Detailed Bill.",
      "Select the patient (or prefill from their Patient profile) and verify Age/Gender and Referred by doctor.",
      "Set Treatment start and end dates, then click dates on the interactive session calendar or click Import completed clinic sessions.",
      "Verify Default session charge and adjust individual session particulars or charges if needed.",
      "Switch to Document preview to verify the formatted statement and automatic Amount in words.",
      "Click Save Draft or Mark Ready for Signature.",
    ],
    keywords: [
      "detailed bill",
      "detailed physiotherapy bill",
      "insurance",
      "reimbursement",
      "date-wise",
      "treatment statement",
      "amount in words",
      "multiple sessions",
    ],
    walkthroughId: "create-detailed-bill",
    sampleQuestions: [
      "Create a detailed physiotherapy bill",
      "Prepare an insurance reimbursement statement",
      "Generate a date-wise treatment statement",
    ],
  },
  {
    id: "detailed-bill-sign-finalize",
    title: "Sign, Finalize, Duplicate & Share Detailed Bills",
    module: "Detailed Physiotherapy Bills",
    route: "/detailed-bills",
    requiredPermissions: ["detailed_bills.read"],
    summary:
      "Manages the full Detailed Bill lifecycle (Draft → Ready for Signature → Signed → Finalized → Shared, plus Cancelled and Superseded revisions) with SHA-256 signature verification.",
    steps: [
      "Open Detailed Bills and filter by status (e.g. Ready for Signature, Signed, or Finalized).",
      "Open the document and click Sign Bill (requires Physiotherapist or Administrator role) to draw on smartphone/mouse or apply a saved signature.",
      "Click Finalize Bill to lock the signed statement, then click Download PDF, Print, or Share on WhatsApp.",
      "Need to revise a signed or finalized statement? Click Create Revision (Supersede) or Duplicate for next billing cycle.",
    ],
    keywords: [
      "sign detailed bill",
      "signature",
      "finalize",
      "finalized",
      "duplicate detailed bill",
      "supersede",
      "unsigned",
      "whatsapp share",
    ],
    sampleQuestions: [
      "Add a signature to a detailed bill",
      "Check whether a document has been signed",
      "Duplicate a previous detailed bill",
    ],
  },
  {
    id: "appointment-schedule",
    title: "Schedule & Manage Clinic / Home Appointments",
    module: "Appointments",
    route: "/appointments",
    requiredPermissions: ["appointments.write"],
    summary:
      "Books clinic or home-visit physiotherapy sessions for registered patients and tracks Requested, Confirmed, Completed, Cancelled, and No-show statuses.",
    steps: [
      "Open Appointments from the sidebar and click New appointment.",
      "Search and select the registered patient.",
      "Choose Date, Time, Visit type (Clinic or Home), Physiotherapist, Status, and optional session notes.",
      "Click Save appointment.",
      "Use the status dropdown on any appointment row to mark sessions Confirmed, Completed, Cancelled, or No-show.",
    ],
    keywords: [
      "appointment",
      "schedule",
      "book session",
      "cancel appointment",
      "no-show",
      "completed appointments",
      "upcoming appointments",
    ],
    walkthroughId: "manage-appointments",
    sampleQuestions: [
      "Create a new appointment",
      "How do I cancel an appointment?",
      "Show today's appointments",
    ],
  },
  {
    id: "inquiries-sync",
    title: "Website Appointment Inquiries & Offline Sync",
    module: "Appointment Inquiries",
    route: "/inquiries",
    requiredPermissions: ["inquiries.read"],
    summary:
      "Automatically synchronizes patient appointment inquiries submitted on the clinic website, caches them locally for offline viewing, and supports search, Clinic/Home filtering, and manual Sync now.",
    steps: [
      "Open Appointment Inquiries in the sidebar.",
      "Check the top synchronization banner to verify connection state and the last successful sync timestamp.",
      "Click Sync now at any time to pull the latest website submissions immediately.",
      "Filter by Clinic visit or Home visit, or search by patient name, 10-digit mobile number, locality, or reference code.",
      "If internet is offline, previously synced inquiries remain available locally and new website submissions sync automatically on reconnection.",
    ],
    keywords: [
      "website inquiries",
      "appointment inquiries",
      "sync",
      "synchronized",
      "offline inquiries",
      "home visit inquiries",
      "clinic visit inquiries",
      "not appearing",
    ],
    walkthroughId: "check-inquiries",
    sampleQuestions: [
      "Show the latest website inquiries",
      "When was the website last synchronized?",
      "Why are new inquiries not appearing?",
    ],
  },
  {
    id: "inquiries-connect",
    title: "Connect Website Inquiry Synchronization",
    module: "Appointment Inquiries",
    route: "/inquiries",
    requiredPermissions: ["settings.write"],
    summary:
      "Pairs the billing application with the clinic website over HTTPS using the website admin password (exchanged once for a dedicated encrypted sync token) or a manual Bearer sync token.",
    steps: [
      "Sign in as an Administrator and open Appointment Inquiries.",
      "Click Connect website (or Sync settings if already paired).",
      "Verify the HTTPS Clinic website URL.",
      "Choose Pair with admin password (your password is used once to issue a token and never stored) or Use sync token.",
      "Click Connect & sync.",
    ],
    keywords: ["connect website", "pair website", "sync token", "sync settings", "inquiry auth error"],
    sampleQuestions: ["How do I connect the website?", "Why is website sync showing an error?"],
  },
  {
    id: "inquiries-enroll",
    title: "Enroll Website Inquiry as a Clinic Patient",
    module: "Appointment Inquiries",
    route: "/inquiries",
    requiredPermissions: ["patients.write"],
    summary:
      "Prefills the standard New Patient form from a website inquiry after checking for duplicate patients by mobile number and name, requiring staff verification and explicit consent confirmation.",
    steps: [
      "Open Appointment Inquiries and locate the patient's inquiry card.",
      "Click Enroll as patient on the inquiry card.",
      "If an existing patient matches the mobile number or name, review the duplicate prompt to open the existing record or continue only if it is a different person.",
      "Verify the prefilled name, mobile, email, and home-visit address in the New Patient form.",
      "Confirm clinic storage consent and click Create patient.",
    ],
    keywords: ["enroll inquiry", "convert inquiry", "inquiry to patient", "duplicate patient check"],
    sampleQuestions: ["How do I convert a website inquiry into a patient?"],
  },
  {
    id: "reports-analytics",
    title: "Financial Reports, Ageing, Service Mix & Exports",
    module: "Reports & Analytics",
    route: "/reports",
    requiredPermissions: ["reports.read"],
    summary:
      "Provides Administrator-only financial analytics across Revenue (daily/weekly/monthly), Outstanding ageing buckets, Top physiotherapy services, Payment methods, and Patient-wise billing with CSV and signed PDF export.",
    steps: [
      "Open Reports from the sidebar (requires Administrator role).",
      "Choose a report tab: Revenue, Outstanding payments, Services, Payment methods, or Patient billing.",
      "Select a date range or quick preset (Today, This week, This month, This FY) and grouping (Day, Week, Month).",
      "Click Export CSV for spreadsheets or Download PDF (with optional electronic signature) for formal clinic statements.",
    ],
    keywords: [
      "reports",
      "analytics",
      "daily revenue",
      "weekly revenue",
      "monthly revenue",
      "ageing",
      "aging",
      "service performance",
      "payment method breakdown",
      "patient billing report",
      "csv export",
      "pdf export",
    ],
    walkthroughId: "explore-reports",
    sampleQuestions: [
      "Show monthly revenue report",
      "Which physiotherapy services generated the most revenue?",
      "How do I export a report to CSV or PDF?",
    ],
  },
  {
    id: "settings-clinic-services",
    title: "Clinic Branding, Numbering, Services, Payment Methods & Tax",
    module: "Settings, Backups & Privacy",
    route: "/settings",
    requiredPermissions: ["settings.write"],
    summary:
      "Configures clinic name, address, phone, logo, default signer credentials, invoice/receipt prefixes, service catalogue pricing, accepted payment methods, and optional GST/tax settings.",
    steps: [
      "Open Settings as an Administrator.",
      "Use Clinic profile to update clinic contact details, default signer name/qualification, logo, and invoice prefix/session default charge.",
      "Open Services & tax to adjust physiotherapy service default prices, add/reorder payment methods, or toggle tax settings (off by default).",
      "Click Save changes in the section you edited.",
    ],
    keywords: [
      "clinic information",
      "clinic logo",
      "invoice numbering",
      "service pricing",
      "payment methods",
      "tax settings",
      "gst settings",
    ],
    sampleQuestions: [
      "How do I update clinic information or logo?",
      "How do I change service pricing or payment methods?",
    ],
  },
  {
    id: "sign-stamp",
    title: "Sign & Stamp: signature and clinic stamp on every bill",
    module: "Settings, Backups & Privacy",
    route: "/settings?tab=sign",
    requiredPermissions: ["signatures.manage"],
    walkthroughId: "setup-sign-stamp",
    summary:
      "Set up once with two phone photos. After that, the doctor's signature and the clinic stamp are added automatically to every invoice and detailed bill he prints or sends on WhatsApp.",
    steps: [
      "Open Settings → Sign & stamp.",
      "Doctor's signature: sign on plain white paper with a dark pen, tap Take photo and photograph it. The app removes the paper by itself. If it looks sideways or upside down, tap Turn.",
      "Clinic stamp (administrator): stamp once on plain white paper, tap Take photo and photograph it. Cleaned the same way.",
      "Keep 'Add the signature and stamp automatically' ticked and tap Done.",
      "From now on, open any bill and tap WhatsApp or Print: the signature and stamp go on by themselves and the bill is locked against changes.",
      "Only the doctor's (or another signing clinician's) login can apply the signature. Reception can print and share bills, but without a signature.",
    ],
    keywords: ["stamp", "clinic stamp", "seal", "sign and stamp", "sign & stamp", "signature photo", "photo of signature", "automatic signature", "auto sign"],
    sampleQuestions: ["How do I add my signature and stamp?", "How do I set up the clinic stamp?", "Why is there no signature on the bill?"],
  },
  {
    id: "share-bill-whatsapp",
    title: "Send a bill on WhatsApp, print it or save it as a picture",
    module: "Invoices",
    route: "/invoices",
    requiredPermissions: ["invoices.read"],
    summary:
      "Every invoice and detailed bill has WhatsApp, Print and More buttons. WhatsApp sends the bill as a clear picture that opens on any phone; Print uses the clinic letterhead pad.",
    steps: [
      "Open the invoice (Invoices) or the detailed bill (Detailed Physiotherapy Bills).",
      "Tap WhatsApp: the phone's share menu opens. Choose WhatsApp, then the patient's chat, and send.",
      "On a computer, the bill picture is saved and the patient's WhatsApp chat opens: attach the saved picture there.",
      "Tap Print to print on the letterhead pad.",
      "Tap More for Save bill as picture, Download PDF, or signing by hand on screen.",
      "When the doctor is signed in and Sign & stamp is set up, the signature and stamp are added automatically first.",
    ],
    keywords: ["whatsapp", "send bill", "share bill", "send invoice", "bill picture", "save image", "print bill", "share invoice"],
    sampleQuestions: ["How do I send a bill on WhatsApp?", "How do I print a bill?", "How do I save a bill as a picture?"],
  },
  {
    id: "settings-signatures-security",
    title: "Electronic Signatures & Password Security",
    module: "Settings, Backups & Privacy",
    route: "/settings?tab=security",
    requiredPermissions: [],
    summary:
      "Allows every staff member to change their own password, and allows Physiotherapists and Administrators to draw and save reusable electronic handwritten signatures.",
    steps: [
      "Open Settings from the sidebar.",
      "In My password, enter your current password and a new strong password (10+ characters) to update your credentials.",
      "Physiotherapists and Administrators can open Electronic signature to draw on canvas (or smartphone touchscreen) and save their reusable signature.",
    ],
    keywords: ["change password", "password management", "saved signature", "electronic signature", "handwritten signature"],
    sampleQuestions: ["How do I change my password?", "How do I save my electronic signature?"],
  },
  {
    id: "settings-staff-users",
    title: "Staff Accounts & Role Permissions",
    module: "Settings, Backups & Privacy",
    route: "/settings?tab=users",
    requiredPermissions: ["users.manage"],
    summary:
      "Creates and manages clinic staff accounts across Admin, Physiotherapist, and Reception roles, enforces password resets, and deactivates former staff.",
    steps: [
      "Open Settings → Staff accounts as an Administrator.",
      "Click Add staff user to create an account with role Admin, Physiotherapist, or Reception.",
      "Use Reset password or Deactivate on existing staff rows when needed.",
    ],
    keywords: ["staff accounts", "users", "add receptionist", "add physiotherapist", "roles", "permissions", "reset password"],
    sampleQuestions: ["How do I add a staff account or reset a password?"],
  },
  {
    id: "settings-backups",
    title: "Database Backups, Verification & Restoration",
    module: "Settings, Backups & Privacy",
    route: "/settings?tab=backups",
    requiredPermissions: ["backups.manage"],
    summary:
      "Creates automatic and manual database snapshots, downloads portable backup archives for external/off-site storage, verifies backup structure, and restores snapshots after explicit confirmation.",
    steps: [
      "Open Settings → Backups as an Administrator.",
      "Review the Backup health card to see the latest snapshot timestamp and total retained snapshots.",
      "Click Back up now to create an immediate snapshot, or Download backup file (.json) to save a copy to an external drive.",
      "To restore from a backup file, select the file, review the record counts, type RESTORE to confirm, and submit.",
    ],
    keywords: [
      "backup",
      "backups",
      "restore",
      "manual backup",
      "scheduled backup",
      "external backup",
      "backup passphrase",
      "verify backup",
    ],
    walkthroughId: "configure-backups",
    sampleQuestions: [
      "When was our last backup?",
      "How do I create or download a backup?",
      "How do I restore a backup?",
    ],
  },
  {
    id: "settings-privacy-audit",
    title: "Retention Review & Security Audit Log",
    module: "Settings, Backups & Privacy",
    route: "/settings?tab=audit",
    requiredPermissions: ["audit.read"],
    summary:
      "Reviews inactive patient records past the configured retention period and inspects the tamper-evident clinic audit log of logins, clinical note views, billing edits, and exports.",
    steps: [
      "Open Settings → Privacy & retention to review inactive records eligible for retention review.",
      "Open Settings → Audit log to inspect chronological user actions across the clinic.",
    ],
    keywords: ["audit log", "security log", "retention", "privacy", "inactive patients", "activity history"],
    sampleQuestions: ["How do I check the audit log?", "How do I run a patient retention review?"],
  },
];

export const WALKTHROUGHS: Record<string, WalkthroughDefinition> = {
  "register-patient": {
    id: "register-patient",
    title: "Register a New Patient",
    subtitle: "Step-by-step patient enrollment with consent verification",
    module: "Patients",
    requiredPermissions: ["patients.write"],
    startRoute: "/patients",
    completionMessage:
      "You're ready to enroll patients! Once you click Create patient, Namma Physio Billing assigns a permanent NPC-P code and opens their profile.",
    steps: [
      {
        id: "open-new-patient",
        route: "/patients",
        targetGuideId: "patients-new-btn",
        title: "Open the New Patient form",
        instruction: "Click the New patient button at the top right to open the enrollment dialog.",
        advanceHint: "Click New patient or press Next.",
      },
      {
        id: "enter-patient-name",
        route: "/patients?new=1",
        targetGuideId: "patient-form-name",
        title: "Enter the patient's full name",
        instruction: "Type the patient's full legal name as it should appear on clinic invoices and reimbursement statements.",
      },
      {
        id: "enter-patient-phone",
        route: "/patients?new=1",
        targetGuideId: "patient-form-phone",
        title: "Record mobile number",
        instruction: "Enter the patient's 10-digit mobile number so you can look up their bills or share documents easily.",
      },
      {
        id: "confirm-consent",
        route: "/patients?new=1",
        targetGuideId: "patient-form-consent",
        title: "Confirm storage consent",
        instruction: "Verify that the patient has consented to Namma Physiotherapy Centre storing their treatment and billing details.",
      },
      {
        id: "save-patient",
        route: "/patients?new=1",
        targetGuideId: "patient-form-submit",
        title: "Save the patient record",
        instruction: "Review the details and click Create patient. The app validates the form and confirms once saved.",
      },
    ],
  },
  "create-invoice": {
    id: "create-invoice",
    title: "Generate a Physiotherapy Invoice",
    subtitle: "Select patient, website service, sessions, discount & payment",
    module: "Invoices",
    requiredPermissions: ["invoices.write"],
    startRoute: "/invoices/new",
    completionMessage:
      "Invoice workflow complete! After clicking Create invoice, you can immediately Print or Download a signed PDF.",
    steps: [
      {
        id: "pick-patient",
        route: "/invoices/new",
        targetGuideId: "invoice-patient-picker",
        title: "Select or register the patient",
        instruction:
          "Search an existing patient by name/mobile, or click + New patient right inside this box to register a walk-in patient instantly.",
      },
      {
        id: "pick-service",
        route: "/invoices/new",
        targetGuideId: "invoice-service-select",
        title: "Choose the physiotherapy service",
        instruction: "Select the patient's treatment from the official Namma Physiotherapy Centre website services list.",
      },
      {
        id: "set-sessions",
        route: "/invoices/new",
        targetGuideId: "invoice-qty-input",
        title: "Enter number of sessions",
        instruction: "Set the session count or quantity. Line totals recalculate automatically.",
      },
      {
        id: "set-price-discount",
        route: "/invoices/new",
        targetGuideId: "invoice-discount-input",
        title: "Verify price & optional discount",
        instruction: "Adjust the unit price if needed, or apply a flat ₹ or percentage (%) discount.",
      },
      {
        id: "payment-option",
        route: "/invoices/new",
        targetGuideId: "invoice-payment-toggle",
        title: "Optional immediate payment",
        instruction:
          "If collecting payment right now, tick Record payment now and choose Cash, UPI, Card, or Bank transfer. Otherwise leave unchecked to track under Outstanding payments.",
        optionalTarget: true,
      },
      {
        id: "submit-invoice",
        route: "/invoices/new",
        targetGuideId: "invoice-submit-btn",
        title: "Review summary & create invoice",
        instruction: "Verify the calculated Total in the Summary card and click Create invoice to save.",
      },
    ],
  },
  "record-payment": {
    id: "record-payment",
    title: "Record a Patient Payment",
    subtitle: "Locate unpaid invoices and issue a numbered receipt",
    module: "Payments & Receipts",
    requiredPermissions: ["payments.write"],
    startRoute: "/invoices?status=outstanding",
    completionMessage:
      "That's it! Opening any unpaid invoice and clicking Record payment updates the balance and issues an official RCPT receipt.",
    steps: [
      {
        id: "filter-outstanding",
        route: "/invoices?status=outstanding",
        targetGuideId: "invoices-status-filter",
        title: "Filter to Outstanding invoices",
        instruction: "Use the Outstanding tab on the Invoices screen to see all unpaid and partially paid bills.",
      },
      {
        id: "search-invoice",
        route: "/invoices?status=outstanding",
        targetGuideId: "invoices-search-input",
        title: "Locate the patient's invoice",
        instruction:
          "Search by patient name or invoice number, click the invoice row to open it, and click Record payment at the top right to save a full or partial payment.",
      },
    ],
  },
  "create-detailed-bill": {
    id: "create-detailed-bill",
    title: "Create a Detailed Physiotherapy Bill",
    subtitle: "5-minute date-wise insurance reimbursement statement",
    module: "Detailed Physiotherapy Bills",
    requiredPermissions: ["detailed_bills.write"],
    startRoute: "/detailed-bills/new",
    completionMessage:
      "Your Detailed Physiotherapy Bill workflow is ready! Once signed and finalized, download the PDF or share via WhatsApp.",
    steps: [
      {
        id: "dbill-patient",
        route: "/detailed-bills/new",
        targetGuideId: "dbill-patient-section",
        title: "Select patient & referral details",
        instruction: "Choose the patient and fill Age/Gender and Referred By doctor for insurance documentation.",
      },
      {
        id: "dbill-period",
        route: "/detailed-bills/new",
        targetGuideId: "dbill-period-section",
        title: "Set treatment period & default rate",
        instruction: "Choose the Treatment Start Date, Treatment End Date, and Default Session Charge.",
      },
      {
        id: "dbill-calendar",
        route: "/detailed-bills/new",
        targetGuideId: "dbill-calendar-section",
        title: "Tap session dates on the calendar",
        instruction:
          "Click each treatment date on the calendar (or click Import completed clinic sessions) to build the date-wise session table automatically.",
      },
      {
        id: "dbill-actions",
        route: "/detailed-bills/new",
        targetGuideId: "dbill-save-actions",
        title: "Preview, sign & download PDF",
        instruction:
          "Review the automatic total and Amount in words, save or mark Ready for Signature, then attach the doctor's electronic signature and download the PDF.",
      },
    ],
  },
  "manage-appointments": {
    id: "manage-appointments",
    title: "Schedule & Update Appointments",
    subtitle: "Book clinic or home visits and update session statuses",
    module: "Appointments",
    requiredPermissions: ["appointments.write"],
    startRoute: "/appointments",
    completionMessage:
      "You can update any appointment's status (Confirmed, Completed, Cancelled, No-show) directly from its row in the register.",
    steps: [
      {
        id: "appointments-filters",
        route: "/appointments",
        targetGuideId: "appointments-filter-bar",
        title: "Filter appointments by date or status",
        instruction: "Switch between Today, Upcoming, or All dates, and filter by Clinic/Home visit or appointment status.",
      },
      {
        id: "appointments-new",
        route: "/appointments",
        targetGuideId: "appointments-new-btn",
        title: "Schedule a new session",
        instruction: "Click New appointment to pick a registered patient, date, time, visit type, and physiotherapist.",
      },
    ],
  },
  "check-inquiries": {
    id: "check-inquiries",
    title: "Check Website Inquiries & Enroll Patients",
    subtitle: "Sync website requests and prefill new patient registration",
    module: "Appointment Inquiries",
    requiredPermissions: ["inquiries.read"],
    startRoute: "/inquiries",
    completionMessage:
      "Website inquiries stay cached locally for offline viewing and never auto-enroll without your explicit review and consent check.",
    steps: [
      {
        id: "inquiries-banner",
        route: "/inquiries",
        targetGuideId: "inquiries-sync-banner",
        title: "Verify website synchronization status",
        instruction:
          "This banner confirms whether automatic website sync is active, when it last ran, or if you are currently viewing cached offline records.",
        optionalTarget: true,
      },
      {
        id: "inquiries-filters",
        route: "/inquiries",
        targetGuideId: "inquiries-search-filter",
        title: "Search or filter Clinic vs Home visits",
        instruction: "Search by patient name, mobile number, locality, or reference code, or filter to Home visit requests.",
      },
      {
        id: "inquiries-enroll",
        route: "/inquiries",
        targetGuideId: "inquiries-enroll-btn",
        title: "Enroll an inquiry as a patient",
        instruction:
          "Click Enroll as patient on any inquiry card to check for existing duplicates and open a prefilled New Patient form.",
        optionalTarget: true,
      },
    ],
  },
  "explore-reports": {
    id: "explore-reports",
    title: "Explore Clinic Reports & Exports",
    subtitle: "Revenue, outstanding ageing, top services & CSV/PDF exports",
    module: "Reports & Analytics",
    requiredPermissions: ["reports.read"],
    startRoute: "/reports",
    completionMessage:
      "All reports use your verified invoice and payment records — Detailed Physiotherapy Bills are never double-counted as invoice revenue.",
    steps: [
      {
        id: "reports-tabs",
        route: "/reports",
        targetGuideId: "reports-tabs",
        title: "Choose a report category",
        instruction:
          "Switch between Revenue, Outstanding payments (with ageing buckets), Services, Payment methods, and Patient billing.",
      },
      {
        id: "reports-dates",
        route: "/reports",
        targetGuideId: "reports-date-controls",
        title: "Select date range or preset",
        instruction: "Pick Today, This week, This month, or This FY — or set custom From/To dates.",
      },
      {
        id: "reports-export",
        route: "/reports",
        targetGuideId: "reports-export-btns",
        title: "Export to CSV or PDF",
        instruction: "Download a spreadsheet CSV or a formatted clinic PDF statement for your accountant.",
      },
    ],
  },
  "setup-sign-stamp": {
    id: "setup-sign-stamp",
    title: "Set up Sign & Stamp",
    subtitle: "Two photos once, then every bill is signed and stamped automatically",
    module: "Settings, Backups & Privacy",
    requiredPermissions: ["signatures.manage"],
    startRoute: "/settings?tab=sign",
    completionMessage:
      "Done. Open any bill and tap WhatsApp or Print: your signature and the clinic stamp are added automatically.",
    steps: [
      {
        id: "sign-stamp-signature",
        route: "/settings?tab=sign",
        targetGuideId: "sign-stamp-signature",
        title: "Photo of your signature",
        instruction: "Sign on plain white paper with a dark pen, then tap Take photo. If the result is sideways or upside down, tap Turn.",
      },
      {
        id: "sign-stamp-stamp",
        route: "/settings?tab=sign",
        targetGuideId: "sign-stamp-stamp",
        title: "Photo of the clinic stamp",
        instruction: "Stamp once on plain white paper, then tap Take photo. The paper is removed automatically.",
        optionalTarget: true,
      },
      {
        id: "sign-stamp-auto",
        route: "/settings?tab=sign",
        targetGuideId: "sign-stamp-auto",
        title: "Keep it automatic and tap Done",
        instruction: "Leave 'Add the signature and stamp automatically' ticked, then tap Done at the bottom.",
        optionalTarget: true,
      },
    ],
  },
  "configure-backups": {
    id: "configure-backups",
    title: "Configure & Download Clinic Backups",
    subtitle: "Create database snapshots and save off-site copies",
    module: "Settings, Backups & Privacy",
    requiredPermissions: ["backups.manage"],
    startRoute: "/settings?tab=backups",
    completionMessage:
      "Best practice: download a backup copy regularly to an encrypted USB drive or secure clinic folder.",
    steps: [
      {
        id: "backups-health",
        route: "/settings?tab=backups",
        targetGuideId: "backups-health-card",
        title: "Check latest backup status",
        instruction: "Review when the last automatic or manual snapshot completed and how many snapshots are stored.",
      },
      {
        id: "backups-actions",
        route: "/settings?tab=backups",
        targetGuideId: "backups-action-btns",
        title: "Run manual backup or download copy",
        instruction:
          "Click Back up now for an instant snapshot, or Download backup file (.json) to store an external copy safely.",
      },
    ],
  },
};

export const ONBOARDING_TOPICS: readonly OnboardingTopic[] = [
  {
    id: "onboard-patient",
    title: "Register your first patient",
    description: "Enroll a patient with mobile number, address, and recorded consent.",
    requiredPermissions: ["patients.write"],
    walkthroughId: "register-patient",
    route: "/patients?new=1",
  },
  {
    id: "onboard-invoice",
    title: "Generate your first invoice",
    description: "Select a website physiotherapy service, sessions, discount, and print/PDF.",
    requiredPermissions: ["invoices.write"],
    walkthroughId: "create-invoice",
    route: "/invoices/new",
  },
  {
    id: "onboard-detailed-bill",
    title: "Create a detailed physiotherapy bill",
    description: "Build a date-wise insurance reimbursement statement with signature.",
    requiredPermissions: ["detailed_bills.write"],
    walkthroughId: "create-detailed-bill",
    route: "/detailed-bills/new",
  },
  {
    id: "onboard-payment",
    title: "Record a payment",
    description: "Settle unpaid or part-paid invoices and issue a numbered receipt.",
    requiredPermissions: ["payments.write"],
    walkthroughId: "record-payment",
    route: "/invoices?status=outstanding",
  },
  {
    id: "onboard-appointments",
    title: "Manage appointments",
    description: "Schedule clinic or home visits and track completed or no-show sessions.",
    requiredPermissions: ["appointments.write"],
    walkthroughId: "manage-appointments",
    route: "/appointments",
  },
  {
    id: "onboard-inquiries",
    title: "Check website inquiries",
    description: "View synced website requests and enroll new patients safely.",
    requiredPermissions: ["inquiries.read"],
    walkthroughId: "check-inquiries",
    route: "/inquiries",
  },
  {
    id: "onboard-reports",
    title: "Understand your reports",
    description: "Review revenue, outstanding ageing buckets, top services, and exports.",
    requiredPermissions: ["reports.read"],
    walkthroughId: "explore-reports",
    route: "/reports",
  },
  {
    id: "onboard-backups",
    title: "Configure secure backups",
    description: "Verify automatic snapshots and download off-site backup copies.",
    requiredPermissions: ["backups.manage"],
    walkthroughId: "configure-backups",
    route: "/settings?tab=backups",
  },
];

export function hasAllPermissions(role: Role, perms: readonly Permission[]): boolean {
  return perms.every((p) => can(role, p));
}

export function getPermittedOnboardingTopics(role: Role): OnboardingTopic[] {
  return ONBOARDING_TOPICS.filter((t) => hasAllPermissions(role, t.requiredPermissions));
}

export function getPermittedFeatures(role: Role): FeatureRegistryItem[] {
  return FEATURE_REGISTRY.filter((f) => hasAllPermissions(role, f.requiredPermissions));
}

export type AssistantIntentId =
  | "medical_boundary"
  | "unsupported_feature"
  | "revenue_today"
  | "revenue_week"
  | "revenue_month"
  | "patients_new_week"
  | "patient_lookup"
  | "patient_clinical_notes"
  | "invoices_unpaid"
  | "invoice_lookup"
  | "outstanding_summary"
  | "payment_methods_breakdown"
  | "payment_history"
  | "top_services"
  | "detailed_bills_status"
  | "appointments_today"
  | "appointments_upcoming"
  | "appointments_completed"
  | "appointments_noshow"
  | "inquiries_summary"
  | "inquiries_home"
  | "inquiries_clinic"
  | "inquiries_lookup"
  | "inquiries_sync_status"
  | "backups_status"
  | "patient_billing_report"
  | "audit_recent"
  | "feature_guide"
  | "unknown";

export type RecognizedIntent = {
  intentId: AssistantIntentId;
  featureId?: string;
  entityQuery?: string;
  unsupportedReason?: string;
};

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

const CANONICAL_VOCAB: Record<string, string[]> = {
  revenue: ["revenue", "earning", "earnings", "income", "sales", "turnover", "collection", "collections", "collected", "money"],
  invoice: ["invoice", "invoices", "bill", "bills", "billing", "invocie", "invoce"],
  patient: ["patient", "patients", "client", "clients", "patinet", "pateint"],
  appointment: ["appointment", "appointments", "session", "sessions", "schedule", "scheduled", "apointment", "booking", "bookings"],
  inquiry: ["inquiry", "inquiries", "enquiry", "enquiries", "lead", "leads", "website request", "website requests"],
  outstanding: ["outstanding", "unpaid", "due", "pending", "balance", "balances", "overdue", "receivable", "part-paid", "partial"],
  detailed: ["detailed", "reimbursement", "insurance", "date-wise", "datewise", "statement", "reimbursment"],
  signature: ["signature", "signatures", "sign", "signed", "unsigned", "handwritten"],
  backup: ["backup", "backups", "bakcup", "restore", "snapshot", "snapshots"],
  report: ["report", "reports", "analytics", "ageing", "aging", "csv", "performance"],
  payment: ["payment", "payments", "paid", "pay", "receipt", "receipts", "upi", "cash"],
};

function normalizeTokens(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[^\w\s/-]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  return raw.map((tok) => {
    for (const [canon, variants] of Object.entries(CANONICAL_VOCAB)) {
      if (variants.includes(tok)) return canon;
      if (tok.length >= 5) {
        for (const v of variants) {
          if (v.length >= 5 && levenshtein(tok, v) <= 1) return canon;
        }
      }
    }
    return tok;
  });
}

function extractCleanEntity(raw: string, prefixes: RegExp[]): string {
  for (const rx of prefixes) {
    const m = raw.match(rx);
    if (m && m[1]) {
      return m[1]
        .trim()
        .replace(/[?.!,]+$/g, "")
        .replace(/^(named|called|for|of|with|id|number|no\.?|mobile|phone)\s+/i, "")
        .trim();
    }
  }
  return "";
}

/**
 * Deterministic, local-only intent recognizer.
 * Never invokes external APIs and never constructs SQL.
 */
export function recognizeAssistantIntent(rawInput: string): RecognizedIntent {
  const trimmed = rawInput.trim();
  if (!trimmed) return { intentId: "unknown" };

  const lower = trimmed.toLowerCase();
  const tokens = normalizeTokens(trimmed);
  const tokenSet = new Set(tokens);
  const normalizedJoined = tokens.join(" ");

  // 1. Medical advice / clinical recommendation boundary check (Section 19)
  if (
    /\b(what exercises|prescribe|dosage|medicine|medication|tablet|diagnose|diagnosis for|should i treat|is surgery needed|cure for|medical advice|clinical protocol for my pain)\b/i.test(
      lower,
    )
  ) {
    return { intentId: "medical_boundary" };
  }

  // 2. Explicit non-existent features check (Section 19: "If a feature does not exist, say so clearly.")
  if (
    /\b(sms reminder|automated sms|bulk whatsapp|marketing blast|payment gateway|razorpay|stripe|online payment link|approve website appointment|gmail inbox|telehealth video|video call)\b/i.test(
      lower,
    )
  ) {
    return {
      intentId: "unsupported_feature",
      unsupportedReason: trimmed,
    };
  }

  // 3. Direct document code / reference lookup (NPC/..., RCPT/..., NPB/..., NPC-P-...)
  const docCodeMatch = trimmed.match(/\b((?:NPC-P-\d+)|(?:NPC\/[\w/-]+)|(?:RCPT\/[\w/-]+)|(?:NPB[\w/-]+)|(?:NPC-\d{6,}[\w-]*))\b/i);
  if (docCodeMatch) {
    const code = docCodeMatch[1];
    if (/^NPC-P-/i.test(code)) {
      return { intentId: "patient_lookup", entityQuery: code };
    }
    if (/^NPC\//i.test(code) || /^RCPT\//i.test(code)) {
      return { intentId: "invoice_lookup", entityQuery: code };
    }
    if (/^NPB/i.test(code)) {
      return { intentId: "detailed_bills_status", entityQuery: code };
    }
    if (/^NPC-/i.test(code)) {
      return { intentId: "inquiries_lookup", entityQuery: code };
    }
  }

  const isHowTo =
    /^(how\s+(do|can|to)|guide\s+me|walk\s+me|teach\s+me|explain|steps\s+to|where\s+(do|can|is)|help\s+me)\b/i.test(
      lower,
    ) || /\b(walkthrough|tutorial|step by step|how do i)\b/i.test(lower);

  // Sign & stamp, and sending bills on WhatsApp
  if (/\b(stamp|seal|sign\s*(?:&|and)\s*stamp|signature\s+photo|photo\s+of\s+(?:my\s+)?signature|auto(?:matic)?\s*sign)/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "sign-stamp" };
  }
  if (/\bno\s+signature\b|\bsignature\s+(?:is\s+)?missing\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "sign-stamp" };
  }
  if (
    (/\bwhatsapp\b/i.test(lower) && /\b(bill|invoice|send|share|patient|receipt)\b/i.test(lower) && !/\b(bulk|marketing|blast|campaign|razorpay)\b/i.test(lower)) ||
    (isHowTo && /\b(save|download)\b.*\b(picture|image|photo)\b/i.test(lower))
  ) {
    return { intentId: "feature_guide", featureId: "share-bill-whatsapp" };
  }

  // 4. Specific action / guidance requests ("Register a new patient", "Create a new invoice", etc.)
  if (
    /\b(register|enroll|enrol|add|create)\b.*\b(new\s+)?(patient|client)\b/i.test(normalizedJoined) ||
    (isHowTo && tokenSet.has("patient") && /\b(register|enroll|enrol|add|new|create)\b/i.test(lower))
  ) {
    return { intentId: "feature_guide", featureId: "patient-register" };
  }

  if (
    /\b(convert|enroll|enrol)\b.*\b(inquiry)\b/i.test(normalizedJoined) ||
    /\binquiry\s+to\s+patient\b/i.test(normalizedJoined)
  ) {
    return { intentId: "feature_guide", featureId: "inquiries-enroll" };
  }

  if (
    /\b(create|generate|make|new|prepare)\b.*\b(detailed|reimbursement|insurance|date-wise|datewise)\b/i.test(
      normalizedJoined,
    ) ||
    /\b(add\s+multiple\s+treatment\s+sessions|duplicate\s+a?\s*previous\s+detailed|add\s+a?\s*signature\s+to\s+detailed|download\s+a?\s*detailed)\b/i.test(
      lower,
    )
  ) {
    if (/\b(sign|signature|duplicate|finalize|finalized|share|supersede)\b/i.test(lower)) {
      return { intentId: "feature_guide", featureId: "detailed-bill-sign-finalize" };
    }
    return { intentId: "feature_guide", featureId: "detailed-bill-create" };
  }

  if (
    /\b(create|generate|make|new|issue)\b.*\b(invoice)\b/i.test(normalizedJoined) ||
    /\b(how\s+do\s+i\s+(add\s+physiotherapy\s+sessions|apply\s+a?\s*discount))\b/i.test(lower)
  ) {
    return { intentId: "feature_guide", featureId: "invoice-create" };
  }

  if (/\b(correct|edit|void|download|print)\b.*\b(invoice|bill)\b/i.test(lower) && isHowTo) {
    return { intentId: "feature_guide", featureId: "invoice-edit-void" };
  }

  if (
    /\b(record|log|enter|take)\b.*\b(payment)\b/i.test(normalizedJoined) ||
    (isHowTo && tokenSet.has("payment") && !/\b(method|methods|breakdown)\b/i.test(lower))
  ) {
    return { intentId: "feature_guide", featureId: "payment-record" };
  }

  if (
    /\b(create|book|schedule|new|cancel)\b.*\b(appointment)\b/i.test(normalizedJoined) ||
    (isHowTo && tokenSet.has("appointment"))
  ) {
    return { intentId: "feature_guide", featureId: "appointment-schedule" };
  }

  if (/\b(connect|pair)\b.*\b(website)\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "inquiries-connect" };
  }

  if (/\bwhy\s+are\s+new\s+(inquiries|enquiries)\s+not\s+appearing\b/i.test(lower)) {
    return { intentId: "inquiries_sync_status" };
  }

  // 5. Clinical notes check (RBAC sensitive! Must hit server RBAC check when asked for data)
  if (/\b(clinical\s+note|clinical\s+notes|treatment\s+note|treatment\s+notes)\b/i.test(lower)) {
    if (isHowTo) return { intentId: "feature_guide", featureId: "patient-clinical-notes" };
    const patEntity = extractCleanEntity(trimmed, [
      /(?:clinical|treatment)\s+notes?\s+(?:for|of)\s+(.+)$/i,
      /show\s+(.+?)'?s?\s+(?:clinical|treatment)\s+notes?/i,
    ]);
    return { intentId: "patient_clinical_notes", entityQuery: patEntity };
  }

  // 6. Audit logs check (RBAC sensitive!)
  if (/\b(audit\s+log|audit\s+logs|security\s+log|recent\s+audit)\b/i.test(lower)) {
    if (isHowTo) return { intentId: "feature_guide", featureId: "settings-privacy-audit" };
    return { intentId: "audit_recent" };
  }

  // 7. Backups status vs how-to
  if (tokenSet.has("backup")) {
    if (
      /\b(when\s+was|status|overdue|health|last\s+backup|have\s+we\s+backed|external\s+backup\s+destination)\b/i.test(
        lower,
      ) &&
      !isHowTo
    ) {
      return { intentId: "backups_status" };
    }
    return { intentId: "feature_guide", featureId: "settings-backups" };
  }

  // 8. Settings / Logo / Password / Anonymisation / CSV / PDF how-to routes
  if (/\b(logo|clinic\s+info|clinic\s+information|invoice\s+numbering|service\s+pricing|tax\s+setting|gst)\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "settings-clinic-services" };
  }
  if (/\b(password|saved\s+signature|my\s+signature)\b/i.test(lower) && !/\bstaff\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "settings-signatures-security" };
  }
  if (/\b(staff\s+account|add\s+staff|add\s+user|manage\s+users|staff\s+role)\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "settings-staff-users" };
  }
  if (/\b(anonymis|anonymiz|export\s+patient|delete\s+patient|retention)\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "patient-export-privacy" };
  }
  if (/\b(csv|export\s+report|download\s+report)\b/i.test(lower)) {
    return { intentId: "feature_guide", featureId: "reports-analytics" };
  }

  // 9. Dashboard & Revenue Data Queries
  if (
    (tokenSet.has("revenue") || /\b(collect|collected|billed|earn|earned|generate|generated|sales)\b/i.test(lower)) &&
    /\b(today|daily)\b/i.test(lower)
  ) {
    return { intentId: "revenue_today" };
  }

  if (
    (tokenSet.has("revenue") || /\b(collect|collected|billed|earn|earned|sales)\b/i.test(lower)) &&
    /\b(week|weekly|7\s*days)\b/i.test(lower)
  ) {
    return { intentId: "revenue_week" };
  }

  if (
    (tokenSet.has("revenue") || /\b(collect|collected|billed|earn|earned|sales)\b/i.test(lower)) &&
    /\b(month|monthly)\b/i.test(lower)
  ) {
    return { intentId: "revenue_month" };
  }

  if (/\b(which|top|most|best|service-wise|service\s+performance)\b/i.test(lower) && /\b(service|services|physiotherapy|revenue)\b/i.test(lower)) {
    return { intentId: "top_services" };
  }

  if (/\b(payment\s+method|payment\s+methods|upi\s+vs\s+cash|mode\s+of\s+payment|available\s+payment\s+methods)\b/i.test(lower)) {
    return { intentId: "payment_methods_breakdown" };
  }

  if (/\b(patient-wise\s+billing|top\s+patients\s+by\s+billing)\b/i.test(lower)) {
    return { intentId: "patient_billing_report" };
  }

  // 10. New patients registered this week
  if (tokenSet.has("patient") && /\b(new|registered|joined|enrolled|added)\b/i.test(lower) && /\b(week|7\s*days|today|month)\b/i.test(lower)) {
    return { intentId: "patients_new_week" };
  }

  // 11. Website Appointment Inquiries
  if (tokenSet.has("inquiry") || /\bwebsite\s+(sync|synchronized|synchronised)\b/i.test(lower)) {
    if (/\b(when\s+was|last\s+sync|last\s+synchroni|sync\s+status|offline)\b/i.test(lower)) {
      return { intentId: "inquiries_sync_status" };
    }
    if (/\bhome\s*visit\b/i.test(lower)) {
      return { intentId: "inquiries_home" };
    }
    if (/\bclinic\s*visit\b/i.test(lower)) {
      return { intentId: "inquiries_clinic" };
    }
    const inqLookup = extractCleanEntity(trimmed, [
      /(?:find|search|lookup|look\s+up|show)\s+(?:an?\s+)?(?:website\s+)?(?:inquiry|enquiry)\s+(?:for|using|by|named|with)?\s*(.+)$/i,
      /(?:inquiry|enquiry)\s+(?:from|for|by)\s+(.+)$/i,
    ]);
    if (inqLookup && !/\b(a\s+patient\s+name|mobile\s+number|latest|new|all)\b/i.test(inqLookup)) {
      return { intentId: "inquiries_lookup", entityQuery: inqLookup };
    }
    return { intentId: "inquiries_summary" };
  }

  // 12. Appointments Queries
  if (tokenSet.has("appointment") || /\bno[- ]?show\b/i.test(lower)) {
    if (/\bno[- ]?show\b/i.test(lower)) return { intentId: "appointments_noshow" };
    if (/\bcompleted\b/i.test(lower)) return { intentId: "appointments_completed" };
    if (/\b(upcoming|tomorrow|next|future)\b/i.test(lower)) return { intentId: "appointments_upcoming" };
    if (/\btoday\b/i.test(lower) || /\bscheduled\b/i.test(lower) || /\bshow\s+appointments\b/i.test(lower)) {
      return { intentId: "appointments_today" };
    }
  }

  // 13. Detailed Physiotherapy Bills status / lookup
  if (
    tokenSet.has("detailed") ||
    /\b(signed|unsigned|finalized|finalised)\s+(document|documents|bill|bills|statement|statements)\b/i.test(lower) ||
    /\bcheck\s+whether\s+a?\s*document\s+has\s+been\s+signed\b/i.test(lower)
  ) {
    const filterHint = /\bunsigned|ready\s+for\s+signature|draft\b/i.test(lower)
      ? "unsigned"
      : /\bfinalized|finalised\b/i.test(lower)
        ? "finalized"
        : /\bsigned\b/i.test(lower)
          ? "signed"
          : "";
    return { intentId: "detailed_bills_status", entityQuery: filterHint };
  }

  // 14. Outstanding Balances & Unpaid Invoices
  if (tokenSet.has("outstanding")) {
    if (/\b(total\s+outstanding|ageing|aging|bucket|buckets|outstanding\s+balance|outstanding\s+balances)\b/i.test(lower)) {
      return { intentId: "outstanding_summary" };
    }
    return { intentId: "invoices_unpaid" };
  }

  // 15. Payment history / receipts
  if (/\b(payment\s+history|recent\s+payments|receipts|retrieve\s+receipt)\b/i.test(lower)) {
    return { intentId: "payment_history" };
  }

  // 16. Invoice specific lookup
  if (tokenSet.has("invoice") && /\b(find|search|lookup|look\s+up|particular|show\s+invoice)\b/i.test(lower)) {
    const invEntity = extractCleanEntity(trimmed, [
      /(?:find|search|lookup|look\s+up|show)\s+(?:a\s+particular\s+|an?\s+)?(?:invoice|bill)\s*(?:for|no\.?|number)?\s*(.*)$/i,
    ]);
    return { intentId: "invoice_lookup", entityQuery: invEntity };
  }

  // 17. Patient search / billing history lookup
  if (
    tokenSet.has("patient") ||
    /\b(billing\s+history|find\s+an?\s+existing\s+patient)\b/i.test(lower) ||
    /\b\d{10}\b/.test(trimmed)
  ) {
    const phoneMatch = trimmed.match(/\b(\d{10})\b/);
    const patEntity =
      phoneMatch?.[1] ??
      extractCleanEntity(trimmed, [
        /(?:billing\s+history|invoices?|details|profile|record)\s+(?:for|of)\s+(?:patient\s+)?(.+)$/i,
        /show\s+(.+?)'s\s+(?:billing\s+history|invoices?|profile|record)/i,
        /(?:find|search|lookup|look\s+up|show)\s+(?:an?\s+existing\s+)?patient\s*(.*)$/i,
      ]);
    const cleaned =
      /\b(a\s+patient'?s?|an?\s+existing\s+patient)\b/i.test(patEntity) ? "" : patEntity;
    return { intentId: "patient_lookup", entityQuery: cleaned };
  }

  // 18. Fallback fuzzy match against FEATURE_REGISTRY
  let bestFeature: FeatureRegistryItem | null = null;
  let bestScore = 0;
  for (const feat of FEATURE_REGISTRY) {
    let score = 0;
    for (const kw of feat.keywords) {
      const kwLower = kw.toLowerCase();
      if (lower.includes(kwLower)) score += 3;
      else {
        const kwParts = kwLower.split(/\s+/);
        for (const kp of kwParts) {
          if (kp.length >= 4 && tokenSet.has(kp)) score += 1;
        }
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestFeature = feat;
    }
  }

  if (bestFeature && bestScore >= 2) {
    return { intentId: "feature_guide", featureId: bestFeature.id };
  }

  // Single-word module shortcuts
  if (tokenSet.has("revenue")) return { intentId: "revenue_month" };
  if (tokenSet.has("report")) return { intentId: "feature_guide", featureId: "reports-analytics" };

  return { intentId: "unknown" };
}
