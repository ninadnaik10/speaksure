import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  ReactNode,
} from "react";
import { apiUrl } from "./api";

export interface User {
  id: string;
  name: string;
  email: string;
}

interface Session {
  token: string;
  user: User;
}

interface AuthState {
  user: User | null;
  login: (email: string, password: string) => Promise<void>;
  signup: (name: string, email: string, password: string) => Promise<void>;
  signOut: () => void;
  // fetch() with the session's bearer token; signs out on a 401.
  authFetch: (path: string, init?: FetchInit) => Promise<Response>;
}

type FetchInit = Parameters<typeof fetch>[1];

const STORAGE_KEY = "speaksure-session";

const AuthContext = createContext<AuthState | undefined>(undefined);

function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
}

// FastAPI returns `detail` as a string, or as a list of validation errors.
async function errorMessage(response: Response): Promise<string> {
  try {
    const body = await response.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail) && body.detail[0]?.msg) {
      return String(body.detail[0].msg).replace(/^Value error, /, "");
    }
  } catch {
    // Non-JSON body; fall through.
  }
  return "Something went wrong. Please try again.";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(loadSession);

  const saveSession = (next: Session | null) => {
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
    setSession(next);
  };

  const signOut = useCallback(() => saveSession(null), []);

  const authenticate = useCallback(async (path: string, body: object) => {
    const response = await fetch(apiUrl(path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(await errorMessage(response));
    saveSession((await response.json()) as Session);
  }, []);

  const login = useCallback(
    (email: string, password: string) =>
      authenticate("auth/login", { email, password }),
    [authenticate]
  );

  const signup = useCallback(
    (name: string, email: string, password: string) =>
      authenticate("auth/signup", { name, email, password }),
    [authenticate]
  );

  const authFetch = useCallback(
    async (path: string, init: FetchInit = {}) => {
      const headers = new Headers(init.headers);
      if (session) headers.set("Authorization", `Bearer ${session.token}`);
      const response = await fetch(apiUrl(path), { ...init, headers });
      if (response.status === 401) signOut();
      return response;
    },
    [session, signOut]
  );

  // Drop a stored session the server no longer accepts (expired, user gone).
  useEffect(() => {
    if (session) authFetch("auth/me").catch(() => {});
    // Only on startup.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const value = useMemo(
    () => ({
      user: session?.user ?? null,
      login,
      signup,
      signOut,
      authFetch,
    }),
    [session, login, signup, signOut, authFetch]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within an AuthProvider");
  return context;
}
