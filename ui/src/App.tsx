import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { ToastProvider } from '@/contexts/ToastContext';
import { BackgroundTasksProvider } from '@/contexts/BackgroundTasksContext';
import ToastContainer from '@/components/common/ToastContainer';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { LanguageProvider } from '@/contexts/LanguageContext';
import { LibraryProvider } from '@/contexts/LibraryContext';
import { Layout, PublicPageChrome } from '@/components/common';
import PublicLanguageSelector from '@/components/common/PublicLanguageSelector';
import LoginPage from '@/pages/LoginPage';
import HomePage from '@/pages/HomePage';
import api from '@/services/api';
import { useLibrary } from '@/contexts/LibraryContext';
import { effectiveStaffAccess, isFeatureEnabled, type FeatureKey } from '@/utils/featureAccess';
import { readerRecordFallback, type StaffAccess } from '@/utils/staffAccess';
import { FirstSetupGate } from '@/components/first-setup/FirstSetupGate';
import LegalInfoModalHost, {
  LegalModalAboutRedirect,
  LegalModalPrivacyRedirect,
} from '@/components/legal/LegalInfoModalHost';

// Route-level code splitting: each page is its own chunk (smaller first load on mobile).
const FirstSetupPage = lazy(() => import('@/pages/FirstSetupPage'));
const MaintenancePage = lazy(() => import('@/pages/MaintenancePage'));
const ForgotPasswordPage = lazy(() => import('@/pages/ForgotPasswordPage'));
const ResetPasswordPage = lazy(() => import('@/pages/ResetPasswordPage'));
const MustChangePasswordPage = lazy(() => import('@/pages/MustChangePasswordPage'));
const BibliosPage = lazy(() => import('@/pages/BibliosPage'));
const ReaderCatalogPage = lazy(() => import('@/pages/ReaderCatalogPage'));
const BiblioDetailPage = lazy(() => import('@/pages/BiblioDetailPage'));
const BiblioEditPage = lazy(() => import('@/pages/BiblioEditPage'));
const BiblioCreatePage = lazy(() => import('@/pages/BiblioCreatePage'));
const InventoryPage = lazy(() => import('@/pages/InventoryPage'));
const WeedingPage = lazy(() => import('@/pages/WeedingPage'));
const WithdrawalDetailPage = lazy(() => import('@/pages/WithdrawalDetailPage'));
const UsersPage = lazy(() => import('@/pages/UsersPage'));
const UserCreatePage = lazy(() => import('@/pages/UserCreatePage'));
const MyLoansPage = lazy(() => import('@/pages/MyLoansPage'));
const MyHoldsPage = lazy(() => import('@/pages/MyHoldsPage'));
const MyPurchaseSuggestionsPage = lazy(() => import('@/pages/MyPurchaseSuggestionsPage'));
const LoansPage = lazy(() => import('@/pages/LoansPage'));
const HoldsPage = lazy(() => import('@/pages/HoldsPage'));
const PickListPage = lazy(() => import('@/pages/PickListPage'));
const TransitsPage = lazy(() => import('@/pages/TransitsPage'));
const Z3950SearchPage = lazy(() => import('@/pages/Z3950SearchPage'));
const ProfilePage = lazy(() => import('@/pages/ProfilePage'));
const DepositsPage = lazy(() => import('@/pages/DepositsPage'));
const DepositsLendersRedirect = lazy(() => import('@/pages/DepositsPage').then((m) => ({ default: m.DepositsLendersRedirect })));
const DepositBatchDetailPage = lazy(() => import('@/pages/DepositBatchDetailPage'));
const UnsubscribeEventsPage = lazy(() => import('@/pages/UnsubscribeEventsPage'));
const PublicEventsPage = lazy(() => import('@/pages/PublicEventsPage'));
const AcquisitionsPage = lazy(() => import('@/pages/AcquisitionsPage'));
const AcquisitionsOrderDetailPage = lazy(() => import('@/pages/AcquisitionsOrderDetailPage'));
const SerialsPage = lazy(() => import('@/pages/SerialsPage'));
const SerialSubscriptionDetailPage = lazy(() => import('@/pages/SerialSubscriptionDetailPage'));
const UserDetailPage = lazy(() => import('@/pages/UserDetailPage'));
const StatsPage = lazy(() => import('@/pages/StatsPage'));
const SettingsPage = lazy(() => import('@/pages/SettingsPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Keep a short soft-cache for in-page remounts, but always refetch when a
      // route remounts so staff never need a hard reload after mutations.
      staleTime: 30 * 1000,
      refetchOnMount: 'always',
      refetchOnWindowFocus: true,
      retry: 1,
    },
  },
});

function FullPageSpinner() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
      <div className="h-10 w-10 border-2 border-indigo-600 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <FullPageSpinner />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/" replace />;
  }

  return <Layout>{children}</Layout>;
}

/** `/` = OPAC login when logged out; `/home` = app dashboard when logged in. */
function RootPage() {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <FullPageSpinner />;
  }

  if (isAuthenticated) {
    return <Navigate to="/home" replace />;
  }

  return <LoginPage />;
}

function useAppAccess() {
  const { user } = useAuth();
  const { libraryInfo } = useLibrary();
  return effectiveStaffAccess(user, api.getToken(), libraryInfo?.enabledFeatures);
}

function RightsRoute({
  allow,
  fallback = '/home',
  children,
}: {
  allow: (access: StaffAccess) => boolean;
  fallback?: string;
  children: React.ReactNode;
}) {
  const access = useAppAccess();
  if (!allow(access)) {
    return <Navigate to={fallback} replace />;
  }
  return <>{children}</>;
}

/** Redirect when an instance module is disabled (same UI for everyone). */
function FeatureRoute({
  feature,
  fallback = '/home',
  children,
}: {
  feature: FeatureKey;
  fallback?: string;
  children: React.ReactNode;
}) {
  const { libraryInfo } = useLibrary();
  if (!isFeatureEnabled(libraryInfo?.enabledFeatures, feature)) {
    return <Navigate to={fallback} replace />;
  }
  return <>{children}</>;
}

/** Reader records need users read. A desk agent is sent back to circulation. */
function UsersRecordRoute({ children }: { children: React.ReactNode }) {
  const access = useAppAccess();
  if (!access.usersRead) {
    return <Navigate to={readerRecordFallback(access)} replace />;
  }
  return <>{children}</>;
}

/** Shareable `/events`: guests get public chrome; signed-in users get layout + calendar (staff manage in-page). */
function EventsEntryPage() {
  const { isAuthenticated, isLoading } = useAuth();
  const { libraryInfo } = useLibrary();

  if (isLoading) {
    return <FullPageSpinner />;
  }

  if (!isFeatureEnabled(libraryInfo?.enabledFeatures, 'events')) {
    return <Navigate to={isAuthenticated ? '/home' : '/'} replace />;
  }

  if (isAuthenticated) {
    return (
      <Layout>
        <PublicEventsPage />
      </Layout>
    );
  }

  return (
    <PublicPageChrome>
      <PublicEventsPage />
    </PublicPageChrome>
  );
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/first-setup" element={<FirstSetupPage />} />
      <Route path="/maintenance" element={<MaintenancePage />} />
      <Route path="/login" element={<Navigate to="/" replace />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/change-password" element={<MustChangePasswordPage />} />

      <Route path="/" element={<RootPage />} />

      <Route
        path="/home"
        element={
          <ProtectedRoute>
            <HomePage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/catalog"
        element={
          <ProtectedRoute>
            <ReaderCatalogPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/biblios"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.internalCatalog} fallback="/catalog">
              <BibliosPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/biblios/new"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.itemsWrite}>
              <BiblioCreatePage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/biblios/:id/edit"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.itemsWrite}>
              <BiblioEditPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/biblios/:id"
        element={
          <ProtectedRoute>
            <BiblioDetailPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/inventory"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="inventory">
              <RightsRoute allow={(access) => access.itemsWrite}>
                <InventoryPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/weeding"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.weeding}>
              <WeedingPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/weeding/:id"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.weeding}>
              <WithdrawalDetailPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/my-loans"
        element={
          <ProtectedRoute>
            <MyLoansPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/my-holds"
        element={
          <ProtectedRoute>
            <MyHoldsPage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/my-suggestions"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="purchaseSuggestions">
              <MyPurchaseSuggestionsPage />
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/loans"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.loansRead}>
              <LoansPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/holds"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.holdsStaff}>
              <HoldsPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/pick-list"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.holdsStaff}>
              <PickListPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/transits"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="transits">
              <RightsRoute allow={(access) => access.holdsStaff}>
                <TransitsPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/profile"
        element={
          <ProtectedRoute>
            <ProfilePage />
          </ProtectedRoute>
        }
      />

      <Route
        path="/users"
        element={
          <ProtectedRoute>
            <UsersRecordRoute>
              <UsersPage />
            </UsersRecordRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/users/new"
        element={
          <ProtectedRoute>
            <UsersRecordRoute>
              <UserCreatePage />
            </UsersRecordRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/users/:id"
        element={
          <ProtectedRoute>
            <UsersRecordRoute>
              <UserDetailPage />
            </UsersRecordRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/stats"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.stats}>
              <StatsPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/settings"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.fullSettings || access.librarySettings}>
              <SettingsPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/z3950"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="z3950">
              <RightsRoute allow={(access) => access.itemsWrite}>
                <Z3950SearchPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/import-iso"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="importIso">
              <RightsRoute allow={(access) => access.itemsWrite}>
                <Navigate to="/biblios?tab=import" replace />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/deposits/lenders"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="deposits">
              <RightsRoute allow={(access) => access.internalCatalog && access.itemsRead}>
                <DepositsLendersRedirect />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/deposits/:id"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="deposits">
              <RightsRoute allow={(access) => access.internalCatalog && access.itemsRead}>
                <DepositBatchDetailPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/deposits"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="deposits">
              <RightsRoute allow={(access) => access.internalCatalog && access.itemsRead}>
                <DepositsPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions/orders/:id"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <AcquisitionsOrderDetailPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions/orders"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <Navigate to="/acquisitions?tab=orders" replace />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions/vendors"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <Navigate to="/acquisitions?tab=vendors" replace />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions/funds"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <Navigate to="/acquisitions?tab=funds" replace />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions/suggestions"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <Navigate to="/acquisitions?tab=suggestions" replace />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/serials/:id"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="serials">
              <RightsRoute allow={(access) => access.serials}>
                <SerialSubscriptionDetailPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />
      <Route
        path="/serials"
        element={
          <ProtectedRoute>
            <FeatureRoute feature="serials">
              <RightsRoute allow={(access) => access.serials}>
                <SerialsPage />
              </RightsRoute>
            </FeatureRoute>
          </ProtectedRoute>
        }
      />

      <Route
        path="/acquisitions"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.acquisitions}>
              <AcquisitionsPage />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route path="/events/manage" element={<Navigate to="/events" replace />} />
      <Route path="/events/unsubscribe" element={<UnsubscribeEventsPage />} />
      <Route path="/events" element={<EventsEntryPage />} />
      <Route path="/public/events" element={<Navigate to="/events" replace />} />

      <Route
        path="/library"
        element={
          <ProtectedRoute>
            <RightsRoute allow={(access) => access.librarySettings}>
              <Navigate to="/settings?tab=library" replace />
            </RightsRoute>
          </ProtectedRoute>
        }
      />

      <Route path="/about" element={<LegalModalAboutRedirect />} />
      <Route path="/privacy" element={<LegalModalPrivacyRedirect />} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <ToastProvider>
            <BackgroundTasksProvider>
              <LibraryProvider>
                <LanguageProvider>
                  <BrowserRouter>
                    <PublicLanguageSelector />
                    <FirstSetupGate>
                      <Suspense fallback={<FullPageSpinner />}>
                        <AppRoutes />
                      </Suspense>
                      <LegalInfoModalHost />
                      <ToastContainer />
                    </FirstSetupGate>
                  </BrowserRouter>
                </LanguageProvider>
              </LibraryProvider>
            </BackgroundTasksProvider>
          </ToastProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
