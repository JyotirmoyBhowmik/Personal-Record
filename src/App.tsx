import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { Toaster } from 'sonner';
import { AppProvider, useApp } from './context/AppContext';
import { AppLayout } from './components/layout/AppLayout';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { DashboardPage } from './views/DashboardPage';
import { PLANNED_MODULES } from './core/moduleRegistry';

const SettingsPage = lazy(() => import('./views/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const PlannedModulePage = lazy(() =>
  import('./views/PlannedModulePage').then((m) => ({ default: m.PlannedModulePage })),
);

// Lazy-loaded existing modules for fast initial load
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
const NotesVaultModule = lazy(() => import('./modules/notes-vault').then((m) => ({ default: m.NotesVaultModule })));
const ShoppingModule = lazy(() => import('./modules/shopping').then((m) => ({ default: m.ShoppingModule })));
const WardrobeModule = lazy(() => import('./modules/wardrobe').then((m) => ({ default: m.WardrobeModule })));
const KitchenModule = lazy(() => import('./modules/kitchen').then((m) => ({ default: m.KitchenModule })));
const PersonalThingsModule = lazy(() => import('./modules/personal-things'));
const HomeInventoryModule = lazy(() => import('./modules/home-inventory'));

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

/**
 * Honors the user's configured default landing route once per browser session
 * when arriving on `/`, while still letting them return to Home freely afterward.
 */
const DefaultLandingHandler: React.FC = () => {
  const { homePrefs, homePrefsLoaded } = useApp();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    if (!homePrefsLoaded) return;
    try {
      if (sessionStorage.getItem('pr_session_booted')) return;
      sessionStorage.setItem('pr_session_booted', '1');
    } catch {
      return;
    }
    if (
      location.pathname === '/' &&
      homePrefs.defaultLandingRoute &&
      homePrefs.defaultLandingRoute !== '/'
    ) {
      navigate(homePrefs.defaultLandingRoute, { replace: true });
    }
  }, [homePrefs.defaultLandingRoute, homePrefsLoaded, location.pathname, navigate]);

  return null;
};

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <DefaultLandingHandler />
        <AppLayout>
          <ErrorBoundary>
            <Suspense fallback={<RouteFallback />}>
              <Routes>
                <Route path="/" element={<DashboardPage />} />
                <Route path="/home" element={<Navigate to="/" replace />} />
                <Route path="/dashboard" element={<Navigate to="/" replace />} />
                <Route path="/settings" element={<SettingsPage />} />

                {/* Existing Section A: Personal (all 12 routes preserved) */}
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
                <Route path="/personal/notes-vault" element={<NotesVaultModule />} />
                <Route path="/personal/shopping" element={<ShoppingModule />} />
                <Route path="/personal/wardrobe" element={<WardrobeModule />} />
                <Route path="/personal/kitchen" element={<KitchenModule />} />
                <Route path="/personal/personal-things" element={<PersonalThingsModule />} />
                <Route path="/personal/home-inventory" element={<HomeInventoryModule />} />

                {/* Existing Section B: Professional (all 15 routes preserved) */}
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

                {/* Upcoming / Planned Module Slots generated from registry */}
                {PLANNED_MODULES.map((mod) => (
                  <Route
                    key={mod.id}
                    path={mod.route}
                    element={<PlannedModulePage moduleId={mod.id} />}
                  />
                ))}

                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </AppLayout>
        <Toaster position="bottom-right" richColors />
        <Analytics />
      </BrowserRouter>
    </AppProvider>
  );
}
