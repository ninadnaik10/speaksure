import React from "react";
import {
  Routes,
  Route,
  NavLink,
  Navigate,
  Link as RouterLink,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { Avatar, Button } from "@heroui/react";
import { AudioLines, LogOut, Moon, Sun } from "lucide-react";
import InterviewPage from "../Pages/InterviewPage";
import InterviewResultPage from "../Pages/InterviewResultPage";
import HomePage from "../Pages/HomePage";
import LoginPage from "../Pages/LoginPage";
import SignupPage from "../Pages/SignupPage";
import { useTheme } from "../components/theme-provider";
import { useAuth } from "../lib/auth";

const NAV_ITEMS = [
  { to: "/", label: "Home" },
  { to: "/interview", label: "Interview" },
  { to: "/interview-result", label: "My results" },
];

export const Logo: React.FC = () => (
  <RouterLink to="/" className="flex items-center gap-2 text-foreground">
    <span className="flex size-8 items-center justify-center rounded-lg bg-accent text-accent-foreground">
      <AudioLines className="size-4" />
    </span>
    <span className="text-lg font-semibold tracking-tight">SpeakSure</span>
  </RouterLink>
);

const ThemeToggle: React.FC = () => {
  const { theme, setTheme } = useTheme();
  const isDark =
    theme === "dark" ||
    (theme === "system" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);

  return (
    <Button
      isIconOnly
      variant="ghost"
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      onPress={() => setTheme(isDark ? "light" : "dark")}
    >
      {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </Button>
  );
};

// Sends signed-out visitors to /login, then back here after they sign in.
const RequireAuth: React.FC<{ children: React.ReactElement }> = ({
  children,
}) => {
  const { user } = useAuth();
  const location = useLocation();
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return children;
};

const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const { user, signOut } = useAuth();

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
      <nav className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
        <div className="flex items-center gap-8">
          <Logo />
          <div className="hidden items-center gap-1 md:flex">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end
                className={({ isActive }) =>
                  `rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-default text-foreground"
                      : "text-muted hover:text-foreground"
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          {user ? (
            <>
              <div className="hidden items-center gap-2 sm:flex">
                <Avatar size="sm" color="accent" variant="soft">
                  <Avatar.Fallback>
                    {user.name.charAt(0).toUpperCase()}
                  </Avatar.Fallback>
                </Avatar>
                <span className="text-sm font-medium">{user.name}</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => {
                  signOut();
                  navigate("/");
                }}
              >
                <LogOut className="size-4" />
                Log out
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                onPress={() => navigate("/login")}
              >
                Log in
              </Button>
              <Button size="sm" onPress={() => navigate("/signup")}>
                Sign up
              </Button>
            </>
          )}
        </div>
      </nav>
    </header>
  );
};

const Structure: React.FC = () => {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <Navbar />
      <main className="flex-1">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route
            path="/interview"
            element={
              <RequireAuth>
                <InterviewPage />
              </RequireAuth>
            }
          />
          <Route
            path="/interview-result"
            element={
              <RequireAuth>
                <InterviewResultPage />
              </RequireAuth>
            }
          />
        </Routes>
      </main>
    </div>
  );
};

export default Structure;
