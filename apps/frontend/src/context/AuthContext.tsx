import { createContext, useContext, useState } from "react";
import { apiFetch, TOKEN_STORAGE_KEY, USER_STORAGE_KEY } from "../lib/api";
import { User } from "../types";

interface AuthResponse {
    token: string;
    user: User;
}

interface AuthContextValue {
    user: User | null;
    token: string | null;
    signin: (email: string, password: string) => Promise<void>;
    signup: (email: string, password: string) => Promise<void>;
    signout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredUser(): User | null {
    try {
        const raw = localStorage.getItem(USER_STORAGE_KEY);
        return raw? (JSON.parse(raw) as User) : null;
    } catch {
        return null;
    }
}


export function AuthProvider({children}: {children: React.ReactNode}) {
    const [token, setToken] = useState<string | null>(() =>
        localStorage.getItem(TOKEN_STORAGE_KEY)
    );

    const [user, setUser] = useState<User | null>(readStoredUser);

    const saveSession = (data: AuthResponse) => {
        localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
        localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(data.user));
        setToken(data.token);
        setUser(data.user);
    };

    const signin = async(email: string, password: string) => {
        const data = await apiFetch<AuthResponse>("/signin", {
            method: "POST",
            body: JSON.stringify({email, password}),
        });
        saveSession(data);
    };

    const signup = async(email: string, password: string) => {
        const data = await apiFetch<AuthResponse>("/signup", {
            method: "POST",
            body: JSON.stringify({email, password}),
        });
        saveSession(data);
    }

    const signout = () => {
        localStorage.removeItem(TOKEN_STORAGE_KEY);
        localStorage.removeItem(USER_STORAGE_KEY);
        setToken(null);
        setUser(null);
    };

    return (
        <AuthContext.Provider value = {{user, token, signin, signup, signout}}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if(!ctx) {
        throw new Error("useAuth must be used inside <AuthProvider>");
    }
    return ctx;
}