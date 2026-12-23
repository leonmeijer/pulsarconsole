import { createBrowserRouter, RouterProvider, Navigate } from "react-router-dom";
import Layout from "./components/shared/Layout";
import { ProtectedRoute } from "./components/auth";
import LoadingSpinner from "./components/shared/LoadingSpinner";
import { useRealtimeSync } from "./hooks/useRealtimeSync";

const fallback = <LoadingSpinner fullScreen label="Loading page…" />;

const router = createBrowserRouter([
  {
    path: "/login",
    hydrateFallbackElement: fallback,
    lazy: async () => ({ Component: (await import("./pages/LoginPage")).default }),
  },
  {
    path: "/",
    hydrateFallbackElement: fallback,
    element: (
      <ProtectedRoute>
        <Layout />
      </ProtectedRoute>
    ),
    children: [
      {
        index: true,
        element: <Navigate to="/dashboard" replace />,
      },
      {
        path: "dashboard",
        lazy: async () => ({ Component: (await import("./pages/Dashboard")).default }),
      },
      {
        path: "tenants",
        lazy: async () => ({ Component: (await import("./pages/Tenants")).default }),
      },
      {
        path: "tenants/:tenant/namespaces",
        lazy: async () => ({ Component: (await import("./pages/Namespaces")).default }),
      },
      {
        path: "tenants/:tenant/namespaces/:namespace/topics",
        lazy: async () => ({ Component: (await import("./pages/Topics")).default }),
      },
      {
        path: "tenants/:tenant/namespaces/:namespace/topics/:topic",
        lazy: async () => ({ Component: (await import("./pages/TopicDetail")).default }),
      },
      {
        path: "tenants/:tenant/namespaces/:namespace/topics/:topic/subscriptions",
        lazy: async () => ({ Component: (await import("./pages/Subscriptions")).default }),
      },
      {
        path: "tenants/:tenant/namespaces/:namespace/topics/:topic/subscription/:subscription",
        lazy: async () => ({ Component: (await import("./pages/SubscriptionDetail")).default }),
      },
      {
        path: "brokers",
        lazy: async () => ({ Component: (await import("./pages/Brokers")).default }),
      },
      {
        path: "audit-logs",
        lazy: async () => ({ Component: (await import("./pages/AuditLogs")).default }),
      },
      {
        path: "notifications",
        lazy: async () => ({ Component: (await import("./pages/Notifications")).default }),
      },
      {
        path: "environment",
        lazy: async () => ({ Component: (await import("./pages/Environment")).default }),
      },
      // Settings routes
      {
        path: "settings/tokens",
        lazy: async () => ({ Component: (await import("./pages/settings/TokensPage")).default }),
      },
      {
        path: "settings/roles",
        lazy: async () => ({ Component: (await import("./pages/settings/RolesPage")).default }),
      },
      {
        path: "settings/users",
        lazy: async () => ({ Component: (await import("./pages/settings/UsersPage")).default }),
      },
      {
        path: "settings/sessions",
        lazy: async () => ({ Component: (await import("./pages/settings/SessionsPage")).default }),
      },
      {
        path: "settings/pulsar-auth",
        lazy: async () => ({ Component: (await import("./pages/settings/PulsarAuthPage")).default }),
      },
      {
        path: "settings/oidc",
        lazy: async () => ({ Component: (await import("./pages/settings/OIDCSettingsPage")).default }),
      },
      {
        path: "settings/notification-channels",
        lazy: async () => ({ Component: (await import("./pages/settings/NotificationChannelsPage")).default }),
      },
    ],
  },
  {
    path: "*",
    element: <Navigate to="/dashboard" replace />,
  }
]);

export default function App() {
  useRealtimeSync();
  return <RouterProvider router={router} />;
}
