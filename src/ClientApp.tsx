'use client';

import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Analytics } from '@vercel/analytics/react';
import { Toaster } from 'sonner';
import { AppProvider, useApp } from './context/AppContext';
import { AppLayout } from './components/layout/AppLayout';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { DashboardPage } from './views/DashboardPage';
import { PLANNED_MODULES } from './core/moduleRegistry';
import { LEGACY_ROUTE_REDIRECTS, canonicalizeRoute } from './core/redirects';
import { installClientErrorReporter } from './lib/client-error-reporter';

const PlannedModulePage = lazy(() =>
  import('./views/PlannedModulePage').then((m) => ({ default: m.PlannedModulePage })),
);
const GroupLandingPage = lazy(() =>
  import('./views/GroupLandingPage').then((m) => ({ default: m.GroupLandingPage })),
);
const AdminModulesPage = lazy(() =>
  import('./views/AdminModulesPage').then((m) => ({ default: m.AdminModulesPage })),
);

// Kept standalone modules
const TaxTdsModule = lazy(() =>
  import('./modules/personal/TaxTdsModule').then((m) => ({ default: m.TaxTdsModule })),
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
const WardrobeModule = lazy(() =>
  import('./modules/wardrobe').then((m) => ({ default: m.WardrobeModule })),
);
const CertDomainTrackerModule = lazy(() =>
  import('./modules/professional/CertDomainTrackerModule').then((m) => ({
    default: m.CertDomainTrackerModule,
  })),
);
const HomelabDashboardModule = lazy(() =>
  import('./modules/professional/HomelabDashboardModule').then((m) => ({
    default: m.HomelabDashboardModule,
  })),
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

// Consolidated / merged workspaces (STEP 3)
const InvestmentsWorkspace = lazy(() => import('./modules/merged/InvestmentsWorkspace'));
const AssetsItemsWorkspace = lazy(() => import('./modules/merged/AssetsItemsWorkspace'));
const KitchenWorkspace = lazy(() => import('./modules/merged/KitchenWorkspace'));
const VaultWorkspace = lazy(() => import('./modules/merged/VaultWorkspace'));
const LearnWorkspace = lazy(() => import('./modules/merged/LearnWorkspace'));
const ConfigAnalyzerWorkspace = lazy(() => import('./modules/merged/ConfigAnalyzerWorkspace'));
const SecurityToolboxWorkspace = lazy(() => import('./modules/merged/SecurityToolboxWorkspace'));
const IacFinopsWorkspace = lazy(() => import('./modules/merged/IacFinopsWorkspace'));
const OperationsWorkspace = lazy(() => import('./modules/merged/OperationsWorkspace'));
const AiAssistantWorkspace = lazy(() => import('./modules/merged/AiAssistantWorkspace'));

// New Personal Modules (STEP 3)
const InsuranceModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.InsuranceModule })),
);
const LoansLendingModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.LoansLendingModule })),
);
const NetWorthModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.NetWorthModule })),
);
const IncomePayslipsModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.IncomePayslipsModule })),
);
const VehiclesModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.VehiclesModule })),
);
const HealthModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.HealthModule })),
);
const CalendarRemindersModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.CalendarRemindersModule })),
);
const TravelModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.TravelModule })),
);
const PeopleOccasionsModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.PeopleOccasionsModule })),
);
const RelocationModule = lazy(() =>
  import('./modules/personal-new').then((m) => ({ default: m.RelocationModule })),
);

// New Professional Modules (STEP 3)
const IpamVlanModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.IpamVlanModule })),
);
const RiskComplianceModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.RiskComplianceModule })),
);
const KnowledgeBaseModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.KnowledgeBaseModule })),
);
const CertificationsCpeModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.CertificationsCpeModule })),
);
const WorkJournalModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.WorkJournalModule })),
);
const ClientsProjectsModule = lazy(() =>
  import('./modules/merged/SharedClientsWorkspace').then((m) => ({ default: m.SharedClientsWorkspace })),
);
const BusinessExpensesModule = lazy(() =>
  import('./modules/professional-new').then((m) => ({ default: m.BusinessExpensesModule })),
);

const RouteFallback: React.FC = () => (
  <div className="space-y-4 animate-pulse" aria-label="Loading module">
    <div className="h-8 w-64 rounded bg-muted" />
    <div className="h-32 w-full rounded-lg bg-muted" />
  </div>
);

const LegacyRouteRedirect: React.FC<{ target: string }> = ({ target }) => {
  const location = useLocation();
  const dest = location.search
    ? canonicalizeRoute(`${location.pathname}${location.search}`)
    : target;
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

/**
 * Client-only mount boundary for the 36-module Personal-Record application inside Next.js App Router.
 */
export function ClientApp() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
    return installClientErrorReporter();
  }, []);

  if (!mounted) {
    return (
      <div
        className="min-h-screen bg-background text-foreground flex items-center justify-center p-6"
        aria-label="Loading Personal Record"
      >
        <div className="w-full max-w-md space-y-3 animate-pulse">
          <div className="h-7 w-48 rounded bg-muted" />
          <div className="h-24 w-full rounded-lg bg-muted" />
        </div>
      </div>
    );
  }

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

                {/* 1. Personal -> Money (9 modules) */}
                <Route path="/personal/money/tax-tds" element={<TaxTdsModule />} />
                <Route path="/personal/money/investments" element={<InvestmentsWorkspace />} />
                <Route path="/personal/money/cards-rewards" element={<CardOptimizerModule />} />
                <Route path="/personal/money/bills" element={<BillsModule />} />
                <Route path="/personal/money/bills/:tab" element={<BillsModule />} />
                <Route path="/personal/money/expense-splitter" element={<ExpenseSplitterModule />} />
                <Route path="/personal/money/insurance" element={<InsuranceModule />} />
                <Route path="/personal/money/loans-lending" element={<LoansLendingModule />} />
                <Route path="/personal/money/net-worth" element={<NetWorthModule />} />
                <Route path="/personal/money/income-payslips" element={<IncomePayslipsModule />} />

                {/* 2. Personal -> Home & Things (3 modules) */}
                <Route path="/personal/home-things/assets-items" element={<AssetsItemsWorkspace />} />
                <Route path="/personal/home-things/wardrobe" element={<WardrobeModule />} />
                <Route path="/personal/home-things/vehicles" element={<VehiclesModule />} />

                {/* 3. Personal -> Kitchen & Food (1 unified module) */}
                <Route path="/personal/kitchen-food/kitchen" element={<KitchenWorkspace />} />

                {/* 4. Personal -> Vault & Health (2 modules) */}
                <Route path="/personal/vault-health/vault" element={<VaultWorkspace />} />
                <Route path="/personal/vault-health/health" element={<HealthModule />} />

                {/* 5. Personal -> Plan & Learn (4 modules) */}
                <Route path="/personal/plan-learn/calendar-reminders" element={<CalendarRemindersModule />} />
                <Route path="/personal/plan-learn/travel" element={<TravelModule />} />
                <Route path="/personal/plan-learn/people-occasions" element={<PeopleOccasionsModule />} />
                <Route path="/personal/plan-learn/learn" element={<LearnWorkspace />} />

                {/* 6. Personal -> Life Events (1 module) */}
                <Route path="/personal/life-events/relocation" element={<RelocationModule />} />

                {/* 7. Professional -> Network & Security (5 modules) */}
                <Route path="/professional/network-security/config-analyzer" element={<ConfigAnalyzerWorkspace />} />
                <Route path="/professional/network-security/cert-domain-tracker" element={<CertDomainTrackerModule />} />
                <Route path="/professional/network-security/security-toolbox" element={<SecurityToolboxWorkspace />} />
                <Route path="/professional/network-security/ipam-vlan" element={<IpamVlanModule />} />
                <Route path="/professional/network-security/risk-compliance" element={<RiskComplianceModule />} />

                {/* 7. Professional -> Cloud & Platform (3 modules) */}
                <Route path="/professional/cloud-platform/iac-drift-cost" element={<IacFinopsWorkspace />} />
                <Route path="/professional/cloud-platform/operations" element={<OperationsWorkspace />} />
                <Route path="/professional/cloud-platform/homelab-dashboard" element={<HomelabDashboardModule />} />

                {/* 8. Professional -> Productivity & Knowledge (4 modules) */}
                <Route path="/professional/productivity-knowledge/ai-assistant" element={<AiAssistantWorkspace />} />
                <Route path="/professional/productivity-knowledge/knowledge-base" element={<KnowledgeBaseModule />} />
                <Route path="/professional/productivity-knowledge/certifications-cpe" element={<CertificationsCpeModule />} />
                <Route path="/professional/productivity-knowledge/work-journal" element={<WorkJournalModule />} />

                {/* 9. Professional -> Business (5 modules) */}
                <Route path="/professional/business/gst-invoice" element={<GstInvoiceModule />} />
                <Route path="/professional/business/appointment-booking" element={<AppointmentBookingModule />} />
                <Route path="/professional/business/inventory-tracker" element={<InventoryTrackerModule />} />
                <Route path="/professional/business/clients-projects" element={<ClientsProjectsModule />} />
                <Route path="/professional/business/business-expenses" element={<BusinessExpensesModule />} />

                {/* Legacy & pre-merge route one-hop client redirects */}
                {Object.entries(LEGACY_ROUTE_REDIRECTS).map(([legacyPath, targetPath]) => (
                  <Route
                    key={legacyPath}
                    path={legacyPath}
                    element={<LegacyRouteRedirect target={targetPath} />}
                  />
                ))}

                {/* Group landing pages */}
                <Route path="/personal/:groupSlug" element={<GroupLandingPage section="personal" />} />
                <Route path="/professional/:groupSlug" element={<GroupLandingPage section="professional" />} />

                {/* Admin routes */}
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
                <Route path="/admin/golive" element={<AdminModulesPage />} />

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
