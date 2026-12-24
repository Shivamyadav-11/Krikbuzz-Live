import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { authAPI } from '../api/client';

const AuthContext = createContext(null);

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY) || '');
  const [user, setUser] = useState(() => {
    try {
      const saved = localStorage.getItem(USER_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(Boolean(localStorage.getItem(TOKEN_KEY)));

  const persist = useCallback((nextToken, nextUser) => {
    setToken(nextToken);
    setUser(nextUser);
    if (nextToken && nextUser) {
      localStorage.setItem(TOKEN_KEY, nextToken);
      localStorage.setItem(USER_KEY, JSON.stringify(nextUser));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (!token) {
      setLoading(false);
      return undefined;
    }
    authAPI
      .me()
      .then((data) => {
        if (active && data?.user) {
          persist(token, data.user);
        }
      })
      .catch(() => {
        if (active) persist('', null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [token, persist]);

  const login = useCallback(
    async (email, password) => {
      const data = await authAPI.login({ email, password });
      persist(data.token, data.user);
      return data;
    },
    [persist]
  );

  const signup = useCallback(
    async (name, email, password) => {
      const data = await authAPI.signup({ name, email, password });
      persist(data.token, data.user);
      return data;
    },
    [persist]
  );

  const logout = useCallback(() => {
    persist('', null);
  }, [persist]);

  const isAdmin = String(user?.role || '').toLowerCase() === 'admin';

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        isAuthenticated: Boolean(token && user),
        isAdmin,
        login,
        signup,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
