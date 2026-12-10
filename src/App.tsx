import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { Toaster } from 'sonner';
import { AppProvider, useApp } from './context/AppContext';
import { AppLayout } from './components/layout/AppLayout';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { DashboardPage } from './views/DashboardPage';
import { PLANNED_MODULES } from './core/moduleRegistry';
import { LEGACY_ROUTE_REDIRECTS, canonicalizeRoute } from './core/redirects';

const PlannedModulePage = lazy(() =>
  import('./views/PlannedModulePage').then((m) => ({ default: m.PlannedModulePage })),
);
const GroupLandingPage = lazy(() =>
  import('./views/GroupLandingPage').then((m) => ({ default: m.GroupLandingPage })),
);
const AdminModulesPage = lazy(() =>
  import('./views/AdminModulesPage').then((m) => ({ default: m.AdminModulesPage })),
);

// Lazy-loaded Personal modules
const TaxTdsModule = lazy(() =>
  import('./modules/personal/TaxTdsModule').then((m) => ({ default: m.TaxTdsModule })),
);
const FdSipLadderModule = lazy(() =>
  import('./modules/personal/FdSipLadderModule').then((m) => ({ default: m.FdSipLadderModule })),
);
const PortfolioTrackerModule = lazy(() =>
  import('./modules/personal/PortfolioTrackerModule').then((m) => ({
    default: m.PortfolioTrackerModule,
  })),
);
const CardOptimizerModule = lazy(() =>
  import('./modules/personal/CardOptimizerModule').then((m) => ({
    default: m.CardOptimizerModule,
  })),
);
const BillsModule = lazy(() => import('./modules/personal/BillsModule'));
const ExpenseSplitterModule = lazy(() =>
  import('./modules/personal/ExpenseSplitterModule').then((m) => ({
    default: m.ExpenseSplitterModule,
  })),
);
const HomeMaintenanceModule = lazy(() =>
  import('./modules/personal/HomeMaintenanceModule').then((m) => ({
    default: m.HomeMaintenanceModule,
  })),
);
const DocumentVaultModule = lazy(() =>
  import('./modules/personal/DocumentVaultModule').then((m) => ({
    default: m.DocumentVaultModule,
  })),
);
const MealPlannerModule = lazy(() =>
  import('./modules/personal/MealPlannerModule').then((m) => ({ default: m.MealPlannerModule })),
);
const LanguageCompanionModule = lazy(() =>
  import('./modules/personal/LanguageCompanionModule').then((m) => ({
    default: m.LanguageCompanionModule,
  })),
);
const InboxTriageModule = lazy(() =>
  import('./modules/personal/InboxTriageModule').then((m) => ({ default: m.InboxTriageModule })),
);
const NotesVaultModule = lazy(() =>
  import('./modules/notes-vault').then((m) => ({ default: m.NotesVaultModule })),
);
const ShoppingModule = lazy(() =>
  import('./modules/shopping').then((m) => ({ default: m.ShoppingModule })),
);
const WardrobeModule = lazy(() =>
  import('./modules/wardrobe').then((m) => ({ default: m.WardrobeModule })),
);
const KitchenModule = lazy(() =>
  import('./modules/kitchen').then((m) => ({ default: m.KitchenModule })),
);
const PersonalThingsModule = lazy(() => import('./modules/personal-things'));
const HomeInventoryModule = lazy(() => import('./modules/home-inventory'));

// Lazy-loaded Professional modules
const FirewallReviewerModule = lazy(() =>
  import('./modules/professional/FirewallReviewerModule').then((m) => ({
    default: m.FirewallReviewerModule,
  })),
);
const CertDomainTrackerModule = lazy(() =>
  import('./modules/professional/CertDomainTrackerModule').then((m) => ({
    default: m.CertDomainTrackerModule,
  })),
);
const NetworkChangePlannerModule = lazy(() =>
  import('./modules/professional/NetworkChangePlannerModule').then((m) => ({
    default: m.NetworkChangePlannerModule,
  })),
);
const PhishingCheckerModule = lazy(() =>
  import('./modules/professional/PhishingCheckerModule').then((m) => ({
    default: m.PhishingCheckerModule,
  })),
);
const SecretsScannerModule = lazy(() =>
  import('./modules/professional/SecretsScannerModule').then((m) => ({
    default: m.SecretsScannerModule,
  })),
);
const IacDriftCostModule = lazy(() =>
  import('./modules/professional/IacDriftCostModule').then((m) => ({
    default: m.IacDriftCostModule,
  })),
);
const RunbookAssistantModule = lazy(() =>
  import('./modules/professional/RunbookAssistantModule').then((m) => ({
    default: m.RunbookAssistantModule,
  })),
);
const DrReadinessModule = lazy(() =>
  import('./modules/professional/DrReadinessModule').then((m) => ({
    default: m.DrReadinessModule,
  })),
);
const HomelabDashboardModule = lazy(() =>
  import('./modules/professional/HomelabDashboardModule').then((m) => ({
    default: m.HomelabDashboardModule,
  })),
);
const ConfigLogAnalyzerModule = lazy(() =>
  import('./modules/professional/ConfigLogAnalyzerModule').then((m) => ({
    default: m.ConfigLogAnalyzerModule,
  })),
);
const MeetingActionsModule = lazy(() =>
  import('./modules/professional/MeetingActionsModule').then((m) => ({
    default: m.MeetingActionsModule,
  })),
);
const CertPrepModule = lazy(() =>
  import('./modules/professional/CertPrepModule').then((m) => ({ default: m.CertPrepModule })),
);
const GstInvoiceModule = lazy(() =>
  import('./modules/professional/GstInvoiceModule').then((m) => ({ default: m.GstInvoiceModule })),
);
const AppointmentBookingModule = lazy(() =>
  import('./modules/professional/AppointmentBookingModule').then((m) => ({
    default: m.AppointmentBookingModule,
  })),
);
const InventoryTrackerModule = lazy(() =>
  import('./modules/professional/InventoryTrackerModule').then((m) => ({
    default: m.InventoryTrackerModule,
  })),
);

const RouteFallback: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-label="Loading module">
    <div className="h-8 w-64 rounded bg-muted" />
    <div className="h-32 w-full rounded-lg bg-muted" />
  </div>
);

/**
 * Client-side redirect fallback for in-SPA links to legacy flat routes.
 * (Server-side HTTP 301 Permanent Redirects are served by proxy.ts.)
 */
const LegacyRouteRedirect: React.FC<{ target: string }> = ({ target }) => {
  const location = useLocation();
  const dest = `${target}${location.search}`;
  return <Navigate to={dest} replace />;
};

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
      navigate(canonicalizeRoute(homePrefs.defaultLandingRoute), { replace: true });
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
                <Route path="/settings" element={<Navigate to="/admin/settings" replace />} />
                <Route path="/settings/backup" element={<Navigate to="/admin/backup" replace />} />

                {/* =========================================================
                    CANONICAL TARGET ROUTES: PERSONAL (6 groups, 17 modules)
                   ========================================================= */}
                {/* 1. Money (/personal/money/*) */}
                <Route path="/personal/money/tax-tds" element={<TaxTdsModule />} />
                <Route path="/personal/money/fd-sip-ladder" element={<FdSipLadderModule />} />
                <Route path="/personal/money/portfolio" element={<PortfolioTrackerModule />} />
                <Route path="/personal/money/cards-rewards" element={<CardOptimizerModule />} />
                <Route path="/personal/money/bills" element={<BillsModule />} />
                <Route path="/personal/money/bills/:tab" element={<BillsModule />} />
                <Route
                  path="/personal/money/expense-splitter"
                  element={<ExpenseSplitterModule />}
                />

                {/* 2. Home (/personal/home/*) */}
                <Route path="/personal/home/rooms-items" element={<HomeInventoryModule />} />
                <Route path="/personal/home/maintenance" element={<HomeMaintenanceModule />} />

                {/* 3. Kitchen & Food (/personal/kitchen-food/*) */}
                <Route path="/personal/kitchen-food/pantry" element={<KitchenModule />} />
                <Route
                  path="/personal/kitchen-food/meal-planner"
                  element={<MealPlannerModule />}
                />
                <Route path="/personal/kitchen-food/shopping" element={<ShoppingModule />} />

                {/* 4. Wardrobe & Things (/personal/wardrobe-things/*) */}
                <Route path="/personal/wardrobe-things/wardrobe" element={<WardrobeModule />} />
                <Route
                  path="/personal/wardrobe-things/personal-things"
                  element={<PersonalThingsModule />}
                />

                {/* 5. Vault (/personal/vault/*) */}
                <Route path="/personal/vault/documents" element={<DocumentVaultModule />} />
                <Route path="/personal/vault/notes" element={<NotesVaultModule />} />

                {/* 6. Learn & AI (/personal/learn-ai/*) */}
                <Route
                  path="/personal/learn-ai/language-companion"
                  element={<LanguageCompanionModule />}
                />
                <Route path="/personal/learn-ai/inbox-triage" element={<InboxTriageModule />} />

                {/* =========================================================
                    CANONICAL TARGET ROUTES: PROFESSIONAL (4 groups, 15 modules)
                   ========================================================= */}
                {/* 7. Network & Security (/professional/network-security/*) */}
                <Route
                  path="/professional/network-security/firewall-reviewer"
                  element={<FirewallReviewerModule />}
                />
                <Route
                  path="/professional/network-security/cert-domain-tracker"
                  element={<CertDomainTrackerModule />}
                />
                <Route
                  path="/professional/network-security/network-change-planner"
                  element={<NetworkChangePlannerModule />}
                />
                <Route
                  path="/professional/network-security/phishing-checker"
                  element={<PhishingCheckerModule />}
                />
                <Route
                  path="/professional/network-security/secrets-scanner"
                  element={<SecretsScannerModule />}
                />
                <Route
                  path="/professional/network-security/config-log-analyzer"
                  element={<ConfigLogAnalyzerModule />}
                />

                {/* 8. Cloud & Platform (/professional/cloud-platform/*) */}
                <Route
                  path="/professional/cloud-platform/iac-drift-cost"
                  element={<IacDriftCostModule />}
                />
                <Route
                  path="/professional/cloud-platform/runbook-assistant"
                  element={<RunbookAssistantModule />}
                />
                <Route
                  path="/professional/cloud-platform/dr-readiness"
                  element={<DrReadinessModule />}
                />
                <Route
                  path="/professional/cloud-platform/homelab-dashboard"
                  element={<HomelabDashboardModule />}
                />

                {/* 9. Productivity & AI (/professional/productivity-ai/*) */}
                <Route
                  path="/professional/productivity-ai/meeting-actions"
                  element={<MeetingActionsModule />}
                />
                <Route
                  path="/professional/productivity-ai/cert-prep"
                  element={<CertPrepModule />}
                />

                {/* 10. Business (/professional/business/*) */}
                <Route
                  path="/professional/business/gst-invoice"
                  element={<GstInvoiceModule />}
                />
                <Route
                  path="/professional/business/appointment-booking"
                  element={<AppointmentBookingModule />}
                />
                <Route
                  path="/professional/business/inventory-tracker"
                  element={<InventoryTrackerModule />}
                />

                {/* =========================================================
                    LEGACY ROUTES -> CLIENT REDIRECT FALLBACKS (301 in proxy.ts)
                   ========================================================= */}
                {Object.entries(LEGACY_ROUTE_REDIRECTS).map(([legacyPath, targetPath]) => (
                  <Route
                    key={legacyPath}
                    path={legacyPath}
                    element={<LegacyRouteRedirect target={targetPath} />}
                  />
                ))}

                {/* =========================================================
                    GROUP LANDING PAGES (/personal/:groupSlug & /professional/:groupSlug)
                   ========================================================= */}
                <Route
                  path="/personal/:groupSlug"
                  element={<GroupLandingPage section="personal" />}
                />
                <Route
                  path="/professional/:groupSlug"
                  element={<GroupLandingPage section="professional" />}
                />

                {/* =========================================================
                    ADMIN ROUTES (hidden from main module grid; requires Level 3)
                   ========================================================= */}
                <Route path="/admin" element={<AdminModulesPage />} />
                <Route path="/admin/settings" element={<AdminModulesPage />} />
                <Route path="/admin/backup" element={<AdminModulesPage />} />
                <Route path="/admin/security" element={<AdminModulesPage />} />
                <Route path="/admin/email" element={<AdminModulesPage />} />
                <Route path="/admin/email-alerts" element={<Navigate to="/admin/email" replace />} />
                <Route path="/admin/modules" element={<AdminModulesPage />} />
                <Route path="/admin/data" element={<AdminModulesPage />} />
                <Route path="/admin/audit" element={<AdminModulesPage />} />
                <Route path="/admin/audit-log" element={<Navigate to="/admin/audit" replace />} />
                <Route path="/admin/reference-data" element={<AdminModulesPage />} />

                {/* Planned Module Slots */}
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
