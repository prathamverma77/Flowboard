import type { ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { RealtimeProvider } from "./context/RealtimeContext";
import AuthPage from "./pages/AuthPage";
import BoardPage from "./pages/BoardPage";
import BoardsPage from "./pages/BoardsPage";
import InvitePage from "./pages/InvitePage";
import LandingPage from "./pages/LandingPage";
import OrganizationPage from "./pages/OrganizationPage";
import RootRoute, { AuthLoadingScreen } from "./routes/RootRoute";

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { token, isInitializing } = useAuth();
  const location = useLocation();

  if (isInitializing) {
    return <AuthLoadingScreen />;
  }

  if (!token) {
    const redirect = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/signin?redirect=${redirect}`} replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: ReactNode }) {
  const { token, isInitializing } = useAuth();

  if (isInitializing) {
    return <AuthLoadingScreen />;
  }

  if (token) {
    return <Navigate to="/orgs" replace />;
  }
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<RootRoute />} />
      <Route path="/home" element={<LandingPage />} />
      <Route
        path="/signin"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="signin" />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/signup"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="signup" />
          </PublicOnlyRoute>
        }
      />
      <Route
        path="/forgot-password"
        element={
          <PublicOnlyRoute>
            <AuthPage mode="forgot" />
          </PublicOnlyRoute>
        }
      />
      {/* Accessible both logged-in and logged-out */}
      <Route path="/invite" element={<InvitePage />} />
      <Route
        path="/orgs"
        element={
          <ProtectedRoute>
            <OrganizationPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/orgs/:orgId/boards"
        element={
          <ProtectedRoute>
            <BoardsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/orgs/:orgId/boards/:boardId"
        element={
          <ProtectedRoute>
            <BoardPage />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <RealtimeProvider>
        <AppRoutes />
      </RealtimeProvider>
    </AuthProvider>
  );
}
