import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  apiFetch,
  TOKEN_STORAGE_KEY,
  USER_STORAGE_KEY,
} from "../lib/api";
import type { User } from "../types";

interface AuthResponse {
  token: string;
  user: User;
}

interface SignupResponse {
  message: string;
  needsVerification: boolean;
  email: string;
}

interface AuthContextValue {
  user: User | null;
  token: string | null;
  isInitializing: boolean;
  signin: (email: string, password: string) => Promise<void>;
  signup: (email: string, password: string, name?: string) => Promise<SignupResponse>;
  verifyOtp: (email: string, code: string) => Promise<void>;
  resendOtp: (email: string) => Promise<void>;
  googleSignin: (idToken: string) => Promise<void>;
  forgotPassword: (email: string) => Promise<void>;
  resetPassword: (email: string, code: string, newPassword: string) => Promise<void>;
  updateProfile: (payload: { name?: string; avatarUrl?: string | null }) => Promise<User>;
  signout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(() =>
    localStorage.getItem(TOKEN_STORAGE_KEY)
  );
  const [user, setUser] = useState<User | null>(readStoredUser);
  const [isInitializing, setIsInitializing] = useState<boolean>(() =>
    Boolean(localStorage.getItem(TOKEN_STORAGE_KEY))
  );
  const validatedTokenRef = useRef<string | null>(null);

  const saveSession = (data: AuthResponse) => {
    localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
    validatedTokenRef.current = data.token;
    setToken(data.token);
    setUser(data.user);
    setIsInitializing(false);
  };

  // Keep React state in sync when api.ts silently refreshes or expires session
  useEffect(() => {
    const onRefreshed = (e: Event) => {
      const nextToken = (e as CustomEvent<string>).detail;
      if (nextToken) {
        validatedTokenRef.current = nextToken;
        setToken(nextToken);
        setIsInitializing(false);
      }
    };
    const onExpired = () => {
      validatedTokenRef.current = null;
      setToken(null);
      setUser(null);
      setIsInitializing(false);
    };

    window.addEventListener("flowboard:token-refreshed", onRefreshed);
    window.addEventListener("flowboard:auth-expired", onExpired);
    return () => {
      window.removeEventListener("flowboard:token-refreshed", onRefreshed);
      window.removeEventListener("flowboard:auth-expired", onExpired);
    };
  }, []);

  // Validate stored token and hydrate latest user profile once on startup
  useEffect(() => {
    if (!token) {
      setIsInitializing(false);
      return;
    }

    if (validatedTokenRef.current === token) {
      setIsInitializing(false);
      return;
    }

    let active = true;
    apiFetch<{ user: User }>("/me")
      .then((res) => {
        if (!active) return;
        const currentToken = localStorage.getItem(TOKEN_STORAGE_KEY);
        validatedTokenRef.current = currentToken;
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(res.user));
        setUser(res.user);
      })
      .catch(() => {})
      .finally(() => {
        if (active) {
          setIsInitializing(false);
        }
      });
    return () => {
      active = false;
    };
  }, [token]);

  const signin = async (email: string, password: string) => {
    const data = await apiFetch<AuthResponse>("/signin", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
    saveSession(data);
  };

  const signup = async (email: string, password: string, name?: string) => {
    return apiFetch<SignupResponse>("/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, ...(name ? { name } : {}) }),
    });
  };

  const verifyOtp = async (email: string, code: string) => {
    const data = await apiFetch<AuthResponse>("/verify-otp", {
      method: "POST",
      body: JSON.stringify({ email, code }),
    });
    saveSession(data);
  };

  const resendOtp = async (email: string) => {
    await apiFetch<{ message: string }>("/resend-otp", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  };

  const googleSignin = async (idToken: string) => {
    const data = await apiFetch<AuthResponse>("/auth/google", {
      method: "POST",
      body: JSON.stringify({ idToken }),
    });
    saveSession(data);
  };

  const forgotPassword = async (email: string) => {
    await apiFetch<{ message: string }>("/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email }),
    });
  };

  const resetPassword = async (
    email: string,
    code: string,
    newPassword: string
  ) => {
    await apiFetch<{ message: string }>("/reset-password", {
      method: "POST",
      body: JSON.stringify({ email, code, newPassword }),
    });
  };

  const updateProfile = async (payload: {
    name?: string;
    avatarUrl?: string | null;
  }) => {
    const res = await apiFetch<{ user: User }>("/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(res.user));
    setUser(res.user);
    return res.user;
  };

  const signout = async () => {
    try {
      await apiFetch("/logout", { method: "POST" }, false);
    } catch {
      // Clear local session even if server request fails
    }
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
    validatedTokenRef.current = null;
    setToken(null);
    setUser(null);
    setIsInitializing(false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isInitializing,
        signin,
        signup,
        verifyOtp,
        resendOtp,
        googleSignin,
        forgotPassword,
        resetPassword,
        updateProfile,
        signout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
