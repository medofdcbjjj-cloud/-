import { lazy, Suspense, useCallback, useState } from 'react';
import AppLayout from './components/AppLayout.jsx';
import AppProviders from './components/AppProviders.jsx';
import { useAuth } from './components/AuthProvider.jsx';
import NotFound from './components/NotFound.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import { useHashRouter } from './utils/router.js';
import ArchivePage from './pages/ArchivePage.jsx';

const OperationsPage = lazy(() => import('./pages/OperationsPage.jsx'));
const ProductFormPage = lazy(() => import('./pages/ProductFormPage.jsx'));
const ProductsPage = lazy(() => import('./pages/ProductsPage.jsx'));
const ReportsPage = lazy(() => import('./pages/ReportsPage.jsx'));
const SettingsPage = lazy(() => import('./pages/SettingsPage.jsx'));
const SuppliersPage = lazy(() => import('./pages/SuppliersPage.jsx'));
const WhatsappPage = lazy(() => import('./pages/WhatsappPage.jsx'));
const CreditPage = lazy(() => import('./pages/CreditPage.jsx'));

function PageFallback() {
  return <div className="page-loading"><div className="spinner spinner--lg" /></div>;
}

function AppRoutes() {
  const { isLoggedIn } = useAuth();
  const router = useHashRouter(isLoggedIn);
  const [commandProductId, setCommandProductId] = useState(null);
  const [forceLowStock, setForceLowStock] = useState(false);
  const clearCommandProduct = useCallback(() => setCommandProductId(null), []);
  const clearForceLowStock = useCallback(() => setForceLowStock(false), []);
  const openLowStock = useCallback(() => {
    setForceLowStock(true);
    router.navigate('/inventory');
  }, [router.navigate]);
  const openCommandProduct = useCallback((productId) => {
    setCommandProductId(productId);
  }, []);

  if (router.resolution?.route.id === 'login') {
    return <LoginPage navigate={router.navigate} />;
  }

  const routeId = router.resolution?.route.id;
  const params = router.resolution?.params || [];
  let page = null;
  if (!router.resolution) page = <NotFound path={router.path} navigate={router.navigate} />;
  if (routeId === 'dashboard') page = <DashboardPage />;
  if (routeId === 'products') {
    page = (
      <ProductsPage
        navigate={router.navigate}
        initialProductId={commandProductId}
        onInitialProductHandled={clearCommandProduct}
      />
    );
  }
  if (routeId === 'archive') {
    page = <ArchivePage navigate={router.navigate} />;
  }
  if (routeId === 'inventory') {
    page = (
      <ProductsPage
        inventory
        navigate={router.navigate}
        forceLowStock={forceLowStock}
        onForceLowStockHandled={clearForceLowStock}
      />
    );
  }
  if (routeId === 'product-new') page = <ProductFormPage navigate={router.navigate} />;
  if (routeId === 'product-edit') page = <ProductFormPage productId={params[0]} navigate={router.navigate} />;
  if (routeId === 'operations') page = <OperationsPage />;
  if (routeId === 'reports') page = <ReportsPage />;
  if (routeId === 'suppliers') page = <SuppliersPage />;
  if (routeId === 'credit') page = <CreditPage />;
  if (routeId === 'settings') page = <SettingsPage navigate={router.navigate} />;
  if (routeId === 'whatsapp') page = <WhatsappPage />;

  return (
    <AppLayout
      path={routeId === 'inventory' || routeId?.startsWith('product-') ? '/products' : router.path}
      navigate={router.navigate}
      onLowStock={openLowStock}
      onProductSelect={openCommandProduct}
    >
      <Suspense fallback={<PageFallback />}>{page}</Suspense>
    </AppLayout>
  );
}

function App() {
  return (
    <AppProviders>
      <AppRoutes />
    </AppProviders>
  );
}

export default App;
