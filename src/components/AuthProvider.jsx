import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authService } from '../services/auth.js';
import { navigate } from '../utils/router.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [isLoggedIn, setIsLoggedIn] = useState(() => authService.isLoggedIn());

  useEffect(() => {
    if (!isLoggedIn) return undefined;
    let active = true;
    authService.getCurrentUser().catch(() => {
      if (active) {
        setIsLoggedIn(false);
        navigate('/login');
      }
    });
    return () => { active = false; };
  }, [isLoggedIn]);

  useEffect(() => {
    const onUnauthorized = () => {
      setIsLoggedIn(false);
      navigate('/login');
    };
    window.addEventListener('apple-care:unauthorized', onUnauthorized);
    return () => window.removeEventListener('apple-care:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (username, password, remember) => {
    return authService.login(username, password, remember);
  }, []);

  const activateSession = useCallback(() => setIsLoggedIn(true), []);

  const logout = useCallback(() => {
    authService.logout();
    setIsLoggedIn(false);
    navigate('/login');
  }, []);

  const value = useMemo(
    () => ({ isLoggedIn, login, activateSession, logout }),
    [isLoggedIn, login, activateSession, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
