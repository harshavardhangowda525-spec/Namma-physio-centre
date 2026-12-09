import { StrictMode, Suspense, lazy } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes } from "react-router";
import "./styles.css";
import { AuthProvider, useAuth } from "./auth";
import { AssistantProvider } from "./assistant";
import { Layout } from "./layout";
import { ChangePasswordPage, LoginPage, SetupPage } from "./pages/login";
import { DashboardPage } from "./pages/dashboard";
import { ToastProvider } from "./ui";
import { setupInstallableApp } from "./install-app";

setupInstallableApp();

const PatientsPage = lazy(() => import("./pages/patients").then((m) => ({ default: m.PatientsPage })));
const PatientDetailPage = lazy(() => import("./pages/patients").then((m) => ({ default: m.PatientDetailPage })));
const InvoicesPage = lazy(() => import("./pages/invoices").then((m) => ({ default: m.InvoicesPage })));
const InvoiceEditorPage = lazy(() => import("./pages/invoice-editor").then((m) => ({ default: m.InvoiceEditorPage })));
const InvoiceViewPage = lazy(() => import("./pages/invoice-view").then((m) => ({ default: m.InvoiceViewPage })));
const ReceiptViewPage = lazy(() => import("./pages/invoice-view").then((m) => ({ default: m.ReceiptViewPage })));
const DetailedBillsPage = lazy(() => import("./pages/detailed-bills").then((m) => ({ default: m.DetailedBillsPage })));
const DetailedBillBuilderPage = lazy(() => import("./pages/detailed-bills").then((m) => ({ default: m.DetailedBillBuilderPage })));
const AppointmentsPage = lazy(() => import("./pages/appointments").then((m) => ({ default: m.AppointmentsPage })));
const AppointmentInquiriesPage = lazy(() => import("./pages/inquiries").then((m) => ({ default: m.AppointmentInquiriesPage })));
const ReportsPage = lazy(() => import("./pages/reports").then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import("./pages/settings").then((m) => ({ default: m.SettingsPage })));

function RouteFallback() {
  return <div className="py-12 text-center text-sm text-muted">Loading…</div>;
}

function Gate() {
  const { ready, user, needsSetup } = useAuth();
  if (!ready) return <div className="grid min-h-dvh place-items-center text-muted">Loading…</div>;
  if (needsSetup) return <SetupPage />;
  if (!user) return (
    <AssistantProvider>
      <LoginPage />
    </AssistantProvider>
  );
  if (user.mustChangePassword) return <ChangePasswordPage forced />;
  return (
    <AssistantProvider>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<DashboardPage />} />
            <Route path="patients" element={<PatientsPage />} />
            <Route path="patients/:id" element={<PatientDetailPage />} />
            <Route path="invoices" element={<InvoicesPage />} />
            <Route path="invoices/new" element={<InvoiceEditorPage />} />
            <Route path="invoices/:id/edit" element={<InvoiceEditorPage />} />
            <Route path="invoices/:id" element={<InvoiceViewPage />} />
            <Route path="detailed-bills" element={<DetailedBillsPage />} />
            <Route path="detailed-bills/new" element={<DetailedBillBuilderPage />} />
            <Route path="detailed-bills/:id" element={<DetailedBillBuilderPage />} />
            <Route path="receipts/:id" element={<ReceiptViewPage />} />
            <Route path="appointments" element={<AppointmentsPage />} />
            <Route path="inquiries" element={<AppointmentInquiriesPage />} />
            <Route path="reports" element={<ReportsPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>
        </Routes>
      </Suspense>
    </AssistantProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ToastProvider>
      <AuthProvider>
        <HashRouter>
          <Gate />
        </HashRouter>
      </AuthProvider>
    </ToastProvider>
  </StrictMode>,
);
