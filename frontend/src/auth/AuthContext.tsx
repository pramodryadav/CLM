import { useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, refreshSession, setAccessToken, setSessionLostHandler } from '../api/client';
import type { Role, User } from '../api/types';

interface AuthState {
  user: User | null;
  loading: boolean;
  /** Returns an MFA token when a second step is needed, otherwise signs in. */
  login: (email: string, password: string) => Promise<{ mfaToken: string } | null>;
  verifyMfa: (mfaToken: string, code: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (...roles: Role[]) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const queryClient = useQueryClient();

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    queryClient.clear();
  }, [queryClient]);

  useEffect(() => {
    setSessionLostHandler(clear);
    // Restore the session from the refresh cookie on page load.
    refreshSession().then((s) => {
      setUser(s?.user ?? null);
      setLoading(false);
    });
  }, [clear]);

  const login = useCallback(async (email: string, password: string) => {
    const res = await api.post<{ user: User; accessToken: string } | { mfaRequired: true; mfaToken: string }>('/auth/login', { email, password });
    if ('mfaRequired' in res) return { mfaToken: res.mfaToken };
    setAccessToken(res.accessToken);
    setUser(res.user);
    return null;
  }, []);

  const verifyMfa = useCallback(async (mfaToken: string, code: string) => {
    const res = await api.post<{ user: User; accessToken: string }>('/auth/mfa/verify', { mfaToken, code });
    setAccessToken(res.accessToken);
    setUser(res.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.post('/auth/logout');
    } finally {
      clear();
    }
  }, [clear]);

  const value = useMemo<AuthState>(
    () => ({ user, loading, login, verifyMfa, logout, can: (...roles) => !!user && roles.includes(user.role) }),
    [user, loading, login, verifyMfa, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
