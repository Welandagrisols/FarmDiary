import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import {
  assignUnownedQueueItemsToUser,
  clearAllStorageForSignOut,
} from "@/lib/offline-storage";

type AuthContextValue = {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    let authEventVersion = 0;

    const publishSession = async (nextSession: Session | null, version: number) => {
      const nextUser = nextSession?.user ?? null;
      if (nextUser) {
        try {
          await assignUnownedQueueItemsToUser(nextUser.id);
        } catch (error) {
          console.warn("[auth] Could not assign older offline actions to this account:", error);
        }
      }
      if (!isMounted || version !== authEventVersion) return;
      setSession(nextSession);
      setUser(nextUser);
      setIsLoading(false);
    };

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      authEventVersion += 1;
      void publishSession(nextSession, authEventVersion);
    });

    supabase.auth.getSession()
      .then(({ data: { session } }) => {
        if (authEventVersion === 0) void publishSession(session, 0);
      })
      .catch((err) => {
        console.warn("[auth] session restore failed:", err);
        if (isMounted && authEventVersion === 0) {
          setSession(null);
          setUser(null);
          setIsLoading(false);
        }
      });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const signIn = useCallback(async (email: string, password: string): Promise<{ error: string | null }> => {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    if (error) return { error: error.message };
    try {
      await assignUnownedQueueItemsToUser(data.user.id);
    } catch (assignmentError) {
      console.warn("[auth] Could not assign older offline actions after sign-in:", assignmentError);
    }
    setSession(data.session);
    setUser(data.user);
    return { error: null };
  }, []);

  const signOut = useCallback(async () => {
    if (user?.id) await assignUnownedQueueItemsToUser(user.id);
    await supabase.auth.signOut();
    await clearAllStorageForSignOut();
  }, [user?.id]);

  return (
    <AuthContext.Provider value={{ user, session, isLoading, signIn, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
