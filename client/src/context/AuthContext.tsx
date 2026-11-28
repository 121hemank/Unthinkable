import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { api } from "../lib/api";
import { AuthUser, UserRole } from "../types";
import { setClinicTimezone } from "../lib/format";

interface AuthContextValue {
    user: AuthUser | null;
    ready: boolean;
    login: (email: string, password: string) => Promise<void>;
    register: (name: string, email: string, password: string, role: "patient" | "doctor") => Promise<void>;
    updateUser: (updated: AuthUser) => void;
    logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: {
    children: ReactNode;
}) {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [ready, setReady] = useState(false);

    useEffect(() => {
        Promise.all([
            api.get<{ user: AuthUser }>("/auth/me").catch(() => null),
            api.get<{ clinicTimezone: string }>("/config").catch(() => null),
        ]).then(([me, config]) => {
            setClinicTimezone(config?.data?.clinicTimezone);
            if (me?.data?.user)
                setUser(me.data.user);
        }).finally(() => setReady(true));
        const clear = () => {
            setUser(null);
            setReady(true);
        };
        window.addEventListener("auth:cleared", clear);
        return () => window.removeEventListener("auth:cleared", clear);
    }, []);

    async function login(email: string, password: string) {
        const { data } = await api.post<{ user: AuthUser }>("/auth/login", { email, password });
        setUser(data.user);
    }

    async function register(name: string, email: string, password: string, role: "patient" | "doctor") {
        const { data } = await api.post<{ user: AuthUser }>("/auth/register", { name, email, password, role });
        setUser(data.user);
    }

    function updateUser(updated: AuthUser) {
        setUser(updated);
    }

    async function logout() {
        await api.post("/auth/logout").catch(() => { });
        setUser(null);
    }

    return (<AuthContext.Provider value={{ user, ready, login, register, updateUser, logout }}>
      {children}
    </AuthContext.Provider>);
}

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx)
        throw new Error("useAuth must be used within AuthProvider");
    return ctx;
}

export type { UserRole };
