import { AuthProvider } from './AuthProvider.jsx';
import { ModalProvider } from './ModalProvider.jsx';
import { ToastProvider } from './ToastProvider.jsx';

export default function AppProviders({ children }) {
  return (
    <AuthProvider>
      <ToastProvider>
        <ModalProvider>{children}</ModalProvider>
      </ToastProvider>
    </AuthProvider>
  );
}
