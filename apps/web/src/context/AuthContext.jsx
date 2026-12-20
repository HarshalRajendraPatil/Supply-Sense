import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { setAccessToken, setUnauthorizedHandler } from '../api/client.js';
import { authApi } from '../api/endpoints.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [role, setRole] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    setRole(null);
    setPermissions([]);
  }, []);

  const applySession = useCallback((data) => {
    if (data.accessToken) setAccessToken(data.accessToken);
    setUser(data.user || null);
    setOrganization(data.organization || null);
    setRole(data.role || null);
    setPermissions(data.permissions || []);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);

    // Attempt silent cookie-based session restore on initial mount
    fetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        applySession(data);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [applySession, clearSession]);

  const login = useCallback(
    async (credentials) => {
      const data = await authApi.login(credentials);
      applySession(data);
      return data;
    },
    [applySession],
  );

  const register = useCallback(
    async (payload) => {
      const data = await authApi.register(payload);
      applySession(data);
      return data;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {}
    clearSession();
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    const data = await authApi.me();
    applySession(data);
    return data;
  }, [applySession]);

  const can = useCallback(
    (permission) => permissions.includes(permission),
    [permissions],
  );

  const value = useMemo(
    () => ({
      user,
      organization,
      role,
      permissions,
      loading,
      isAuthenticated: Boolean(user && organization),
      login,
      register,
      logout,
      refreshMe,
      can,
    }),
    [user, organization, role, permissions, loading, login, register, logout, refreshMe, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
