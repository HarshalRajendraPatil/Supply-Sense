import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { attemptRefresh, bumpSessionGeneration, setAccessToken, setUnauthorizedHandler } from '../api/client.js';
import { authApi } from '../api/endpoints.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [role, setRole] = useState(null);
  const [permissions, setPermissions] = useState([]);
  const [loading, setLoading] = useState(true);

  const clearSession = useCallback(() => {
    bumpSessionGeneration();
    setAccessToken(null);
    setUser(null);
    setOrganization(null);
    setMemberships([]);
    setRole(null);
    setPermissions([]);
  }, []);

  const applySession = useCallback((data) => {
    if (data.accessToken) setAccessToken(data.accessToken);
    setUser(data.user || null);
    setOrganization(data.organization || null);
    setRole(data.role || null);
    setPermissions(data.permissions || []);
    if (Array.isArray(data.memberships)) {
      setMemberships(data.memberships);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setUnauthorizedHandler(clearSession);

    // Reuse attemptRefresh deduplicator so React StrictMode double-mounts never trigger concurrent rotation
    attemptRefresh()
      .then((data) => {
        if (!active || !data) return;
        applySession(data);
        return authApi.listOrganizations().then((res) => {
          if (active && Array.isArray(res?.items)) setMemberships(res.items);
        }).catch(() => {});
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applySession, clearSession]);

  const loadMemberships = useCallback(async () => {
    try {
      const res = await authApi.listOrganizations();
      if (Array.isArray(res?.items)) setMemberships(res.items);
    } catch {}
  }, []);

  const login = useCallback(
    async (credentials) => {
      const data = await authApi.login(credentials);
      applySession(data);
      await loadMemberships();
      return data;
    },
    [applySession, loadMemberships],
  );

  const register = useCallback(
    async (payload) => {
      const data = await authApi.register(payload);
      applySession(data);
      await loadMemberships();
      return data;
    },
    [applySession, loadMemberships],
  );

  const logout = useCallback(async () => {
    clearSession();
    try {
      await authApi.logout();
    } catch {}
  }, [clearSession]);

  const refreshMe = useCallback(async () => {
    const data = await authApi.me();
    applySession(data);
    return data;
  }, [applySession]);

  const switchOrganization = useCallback(
    async (organizationId) => {
      const data = await authApi.switchOrganization(organizationId);
      applySession(data);
      window.dispatchEvent(new Event('ss:notifications-changed'));
      return data;
    },
    [applySession],
  );

  const acceptInvitation = useCallback(async (memberId) => {
    const res = await authApi.acceptInvitation(memberId);
    if (Array.isArray(res?.memberships)) setMemberships(res.memberships);
    return res;
  }, []);

  const declineInvitation = useCallback(async (memberId) => {
    const res = await authApi.declineInvitation(memberId);
    if (Array.isArray(res?.memberships)) setMemberships(res.memberships);
    return res;
  }, []);

  const can = useCallback(
    (permission) => permissions.includes(permission),
    [permissions],
  );

  const value = useMemo(
    () => ({
      user,
      organization,
      memberships,
      role,
      permissions,
      loading,
      isAuthenticated: Boolean(user && organization),
      login,
      register,
      logout,
      clearSession,
      refreshMe,
      switchOrganization,
      acceptInvitation,
      declineInvitation,
      can,
    }),
    [user, organization, memberships, role, permissions, loading, login, register, logout, clearSession, refreshMe, switchOrganization, acceptInvitation, declineInvitation, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
