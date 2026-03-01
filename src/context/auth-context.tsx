import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

import { clearToken, getToken, saveToken } from '@/lib/auth';
import { type GitHubUser, validateToken } from '@/lib/github-api';

type AuthContextType = {
  token: string | null;
  user: GitHubUser | null;
  loading: boolean;
  signInWithToken: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<GitHubUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      const saved = await getToken();
      if (!saved) {
        setLoading(false);
        return;
      }

      try {
        const profile = await validateToken(saved);
        setToken(saved);
        setUser(profile);
      } catch {
        await clearToken();
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const value = useMemo<AuthContextType>(
    () => ({
      token,
      user,
      loading,
      async signInWithToken(inputToken: string) {
        const normalized = inputToken.trim();
        const profile = await validateToken(normalized);
        await saveToken(normalized);
        setToken(normalized);
        setUser(profile);
      },
      async signOut() {
        await clearToken();
        setToken(null);
        setUser(null);
      },
    }),
    [loading, token, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return context;
}
