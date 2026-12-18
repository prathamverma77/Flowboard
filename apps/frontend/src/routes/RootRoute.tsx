import { Navigate } from "react-router-dom";
import { Kanban } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import LandingPage from "../pages/LandingPage";

export function AuthLoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50">
      <div className="flex flex-col items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-sm">
          <Kanban className="h-5 w-5 animate-pulse" />
        </div>
        <p className="text-xs font-medium text-slate-500">
          Checking session...
        </p>
      </div>
    </div>
  );
}

export default function RootRoute() {
  const { token, isInitializing } = useAuth();

  if (isInitializing) {
    return <AuthLoadingScreen />;
  }

  if (token) {
    return <Navigate to="/orgs" replace />;
  }

  return <LandingPage />;
}
