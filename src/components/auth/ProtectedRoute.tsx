import { appPath } from "@/deployment";
import { useContext } from 'react';
import { Embedded } from '@/workspace/guest';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import LoadingSpinner from '@/components/shared/LoadingSpinner';

interface ProtectedRouteProps {
  children: React.ReactNode;
  requireAuth?: boolean;
}

export default function ProtectedRoute({ children, requireAuth = true }: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, authRequired } = useAuth();
  const location = useLocation();
  const embedded = useContext(Embedded);

  // Show loading while checking auth state
  if (isLoading) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-background">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  // If auth is not required by the system, allow access
  if (!authRequired) {
    return <>{children}</>;
  }

  // If auth is required but user is not authenticated
  if (requireAuth && !isAuthenticated) {
    if (embedded) {
      return <section className="p-6 space-y-4">
        <h1 className="text-xl font-semibold">Sign in to Pulsar Console</h1>
        <p>Use a separate tab to sign in, then retry this screen.</p>
        <a className="text-primary underline" href={appPath("/login")} target="_blank" rel="noopener noreferrer">Open sign-in</a>
        <button className="ml-4 rounded-lg border px-3 py-1" onClick={() => window.location.reload()}>Retry</button>
      </section>;
    }
    // Save the attempted URL for redirecting after login
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return <>{children}</>;
}
