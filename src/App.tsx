import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
import { AppProvider } from './context/AppContext';
import { AppLayout } from './components/layout/AppLayout';
import { DashboardPage } from './pages/DashboardPage';
import { SettingsPage } from './pages/SettingsPage';

// Lazy-loaded modules for fast initial load and Lighthouse > 90 performance
const TaxTdsModule = lazy(() => import('./modules/personal/TaxTdsModule').then((m) => ({ default: m.TaxTdsModule })));
const FdSipLadderModule = lazy(() => import('./modules/personal/FdSipLadderModule').then((m) => ({ default: m.FdSipLadderModule })));
const PortfolioTrackerModule = lazy(() => import('./modules/personal/PortfolioTrackerModule').then((m) => ({ default: m.PortfolioTrackerModule })));
const CardOptimizerModule = lazy(() => import('./modules/personal/CardOptimizerModule').then((m) => ({ default: m.CardOptimizerModule })));
const SubscriptionsModule = lazy(() => import('./modules/personal/SubscriptionsModule').then((m) => ({ default: m.SubscriptionsModule })));
const ExpenseSplitterModule = lazy(() => import('./modules/personal/ExpenseSplitterModule').then((m) => ({ default: m.ExpenseSplitterModule })));
const HomeMaintenanceModule = lazy(() => import('./modules/personal/HomeMaintenanceModule').then((m) => ({ default: m.HomeMaintenanceModule })));
const UtilityMetersModule = lazy(() => import('./modules/personal/UtilityMetersModule').then((m) => ({ default: m.UtilityMetersModule })));
const DocumentVaultModule = lazy(() => import('./modules/personal/DocumentVaultModule').then((m) => ({ default: m.DocumentVaultModule })));
const MealPlannerModule = lazy(() => import('./modules/personal/MealPlannerModule').then((m) => ({ default: m.MealPlannerModule })));
const LanguageCompanionModule = lazy(() => import('./modules/personal/LanguageCompanionModule').then((m) => ({ default: m.LanguageCompanionModule })));
const InboxTriageModule = lazy(() => import('./modules/personal/InboxTriageModule').then((m) => ({ default: m.InboxTriageModule })));

const FirewallReviewerModule = lazy(() => import('./modules/professional/FirewallReviewerModule').then((m) => ({ default: m.FirewallReviewerModule })));
const CertDomainTrackerModule = lazy(() => import('./modules/professional/CertDomainTrackerModule').then((m) => ({ default: m.CertDomainTrackerModule })));
const NetworkChangePlannerModule = lazy(() => import('./modules/professional/NetworkChangePlannerModule').then((m) => ({ default: m.NetworkChangePlannerModule })));
const PhishingCheckerModule = lazy(() => import('./modules/professional/PhishingCheckerModule').then((m) => ({ default: m.PhishingCheckerModule })));
const SecretsScannerModule = lazy(() => import('./modules/professional/SecretsScannerModule').then((m) => ({ default: m.SecretsScannerModule })));
const IacDriftCostModule = lazy(() => import('./modules/professional/IacDriftCostModule').then((m) => ({ default: m.IacDriftCostModule })));
const RunbookAssistantModule = lazy(() => import('./modules/professional/RunbookAssistantModule').then((m) => ({ default: m.RunbookAssistantModule })));
const DrReadinessModule = lazy(() => import('./modules/professional/DrReadinessModule').then((m) => ({ default: m.DrReadinessModule })));
const HomelabDashboardModule = lazy(() => import('./modules/professional/HomelabDashboardModule').then((m) => ({ default: m.HomelabDashboardModule })));
const ConfigLogAnalyzerModule = lazy(() => import('./modules/professional/ConfigLogAnalyzerModule').then((m) => ({ default: m.ConfigLogAnalyzerModule })));
const MeetingActionsModule = lazy(() => import('./modules/professional/MeetingActionsModule').then((m) => ({ default: m.MeetingActionsModule })));
const CertPrepModule = lazy(() => import('./modules/professional/CertPrepModule').then((m) => ({ default: m.CertPrepModule })));
const GstInvoiceModule = lazy(() => import('./modules/professional/GstInvoiceModule').then((m) => ({ default: m.GstInvoiceModule })));
const AppointmentBookingModule = lazy(() => import('./modules/professional/AppointmentBookingModule').then((m) => ({ default: m.AppointmentBookingModule })));
const InventoryTrackerModule = lazy(() => import('./modules/professional/InventoryTrackerModule').then((m) => ({ default: m.InventoryTrackerModule })));

const RouteFallback: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-label="Loading module">
    <div className="h-8 w-64 rounded bg-muted" />
    <div className="h-32 w-full rounded-lg bg-muted" />
  </div>
);

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <AppLayout>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<DashboardPage />} />
              <Route path="/settings" element={<SettingsPage />} />

              {/* Section A: Personal */}
              <Route path="/personal/tax-tds" element={<TaxTdsModule />} />
              <Route path="/personal/fd-sip-ladder" element={<FdSipLadderModule />} />
              <Route path="/personal/portfolio-tracker" element={<PortfolioTrackerModule />} />
              <Route path="/personal/card-optimizer" element={<CardOptimizerModule />} />
              <Route path="/personal/subscriptions" element={<SubscriptionsModule />} />
              <Route path="/personal/expense-splitter" element={<ExpenseSplitterModule />} />
              <Route path="/personal/home-maintenance" element={<HomeMaintenanceModule />} />
              <Route path="/personal/utility-meters" element={<UtilityMetersModule />} />
              <Route path="/personal/document-vault" element={<DocumentVaultModule />} />
              <Route path="/personal/meal-planner" element={<MealPlannerModule />} />
              <Route path="/personal/language-companion" element={<LanguageCompanionModule />} />
              <Route path="/personal/inbox-triage" element={<InboxTriageModule />} />

              {/* Section B: Professional */}
              <Route path="/professional/firewall-reviewer" element={<FirewallReviewerModule />} />
              <Route path="/professional/cert-domain-tracker" element={<CertDomainTrackerModule />} />
              <Route path="/professional/network-change-planner" element={<NetworkChangePlannerModule />} />
              <Route path="/professional/phishing-checker" element={<PhishingCheckerModule />} />
              <Route path="/professional/secrets-scanner" element={<SecretsScannerModule />} />
              <Route path="/professional/iac-drift-cost" element={<IacDriftCostModule />} />
              <Route path="/professional/runbook-assistant" element={<RunbookAssistantModule />} />
              <Route path="/professional/dr-readiness" element={<DrReadinessModule />} />
              <Route path="/professional/homelab-dashboard" element={<HomelabDashboardModule />} />
              <Route path="/professional/config-log-analyzer" element={<ConfigLogAnalyzerModule />} />
              <Route path="/professional/meeting-actions" element={<MeetingActionsModule />} />
              <Route path="/professional/cert-prep" element={<CertPrepModule />} />
              <Route path="/professional/gst-invoice" element={<GstInvoiceModule />} />
              <Route path="/professional/appointment-booking" element={<AppointmentBookingModule />} />
              <Route path="/professional/inventory-tracker" element={<InventoryTrackerModule />} />

              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </AppLayout>
        <Toaster position="bottom-right" richColors />
      </BrowserRouter>
    </AppProvider>
  );
}
