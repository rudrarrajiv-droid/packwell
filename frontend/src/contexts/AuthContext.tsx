import React, { createContext, useContext, useState, useEffect } from 'react';
import type { AppUser } from '../lib/auth/users';

import { deleteSession, listenToSession, updateSessionActivity } from '../lib/supabase/userSessionService';

interface AuthContextType {
  user: AppUser | null;
  sessionId: string | null;
  login: (user: AppUser, sessionId: string) => void;
  logout: () => void;
  isLoading: boolean;
  hasRole: (role: 'ADMIN' | 'LIMITED') => boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes of inactivity

const isSessionIdleExpired = (): boolean => {
  const lastActive = parseInt(localStorage.getItem('packwell_last_active') || '0', 10);
  return lastActive > 0 && Date.now() - lastActive > IDLE_TIMEOUT_MS;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AppUser | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Restore session on load only if it hasn't expired due to idle timeout
    const storedUser = localStorage.getItem('packwell_user');
    const storedSessionId = localStorage.getItem('packwell_session_id');
    
    if (storedUser && storedSessionId) {
      if (isSessionIdleExpired()) {
        localStorage.removeItem('packwell_user');
        localStorage.removeItem('packwell_session_id');
        localStorage.removeItem('packwell_last_active');
        void deleteSession(storedSessionId);
      } else {
        try {
          setUser(JSON.parse(storedUser));
          setSessionId(storedSessionId);
        } catch (e) {
          console.error('Failed to restore session');
          localStorage.removeItem('packwell_user');
          localStorage.removeItem('packwell_session_id');
        }
      }
    }
    setIsLoading(false);
  }, []);

  // Realtime Session Listener & cross-tab logout sync
  useEffect(() => {
    if (sessionId && user) {
      const unsubscribe = listenToSession(sessionId, () => {
        // Session was deleted remotely
        logoutLocally();
      });
      const handleStorage = (e: StorageEvent) => {
        if (e.key === 'packwell_session_id' && !e.newValue) {
          logoutLocally();
        }
      };
      window.addEventListener('storage', handleStorage);
      return () => {
        unsubscribe();
        window.removeEventListener('storage', handleStorage);
      };
    }
  }, [sessionId, user]);

  // Idle Timer Auto-Logout (handles awake idle, sleep/wake, and hidden tabs)
  useEffect(() => {
    if (!user) return;
    
    let throttleTimer: any = null;
    let isLoggingOut = false;
    let lastServerSyncAt = Date.now();

    const triggerIdleLogout = () => {
      if (isLoggingOut) return;
      isLoggingOut = true;
      void logout();
    };
    
    const updateActivity = () => {
      // Check expiry FIRST so mousemove after PC sleep cannot rescue an expired session
      if (isSessionIdleExpired()) {
        triggerIdleLogout();
        return;
      }

      if (throttleTimer) return;
      
      localStorage.setItem('packwell_last_active', Date.now().toString());
      
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
      }, 30000); // Throttle local timestamp writes to max once per 30s
    };

    const checkIdleAndSync = () => {
      if (isSessionIdleExpired()) {
        triggerIdleLogout();
        return;
      }
      const nowMs = Date.now();
      if (sessionId && !document.hidden && nowMs - lastServerSyncAt >= 5 * 60 * 1000) {
        lastServerSyncAt = nowMs;
        updateSessionActivity(sessionId);
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkIdleAndSync();
      }
    };
    
    const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
    events.forEach(event => document.addEventListener(event, updateActivity, true));
    document.addEventListener('visibilitychange', handleVisibilityChange);
    
    // Check every 30s locally for idle logout (0 network cost when idle or hidden)
    const interval = setInterval(checkIdleAndSync, 30000);
    
    // Only stamp initial activity if not already expired
    if (isSessionIdleExpired()) {
      triggerIdleLogout();
    } else if (!localStorage.getItem('packwell_last_active')) {
      localStorage.setItem('packwell_last_active', Date.now().toString());
    }
    
    return () => {
      events.forEach(event => document.removeEventListener(event, updateActivity, true));
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      clearInterval(interval);
      if (throttleTimer) clearTimeout(throttleTimer);
    };
  }, [user, sessionId]);

  const login = (newUser: AppUser, newSessionId: string) => {
    localStorage.setItem('packwell_user', JSON.stringify(newUser));
    localStorage.setItem('packwell_session_id', newSessionId);
    localStorage.setItem('packwell_last_active', Date.now().toString());
    setUser(newUser);
    setSessionId(newSessionId);
  };

  const logoutLocally = () => {
    localStorage.removeItem('packwell_user');
    localStorage.removeItem('packwell_session_id');
    localStorage.removeItem('packwell_last_active');
    setUser(null);
    setSessionId(null);
  };

  const logout = async () => {
    if (sessionId) {
      await deleteSession(sessionId);
    }
    logoutLocally();
  };

  const hasRole = (role: 'ADMIN' | 'LIMITED') => {
    return user?.role === role;
  };

  return (
    <AuthContext.Provider value={{ user, sessionId, login, logout, isLoading, hasRole }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
