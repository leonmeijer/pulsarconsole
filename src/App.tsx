import type { ComponentType } from "react";
import { createBrowserRouter, RouterProvider, Navigate, redirect, type RouteObject } from "react-router-dom";
import Layout from "./components/shared/Layout";
import { ProtectedRoute } from "./components/auth";
import LoadingSpinner from "./components/shared/LoadingSpinner";
import { useRealtimeSync } from "./hooks/useRealtimeSync";
import { detailPath, screens } from "./workspace/contract";
import { basename } from "./workspace/guest";

const fallback = <LoadingSpinner fullScreen label="Loading page…" />;
const pages = import.meta.glob<{ default: ComponentType }>([
  "./pages/**/*.tsx", "!./pages/**/*.test.tsx", "!./pages/**/*.spec.tsx",
]);

const routes: RouteObject[] = screens.map(screen => {
  const load = pages[`./pages/${screen.page}.tsx`];
  if (!load) throw new Error("Missing Pulsar screen " + screen.id);
  return {
    path: screen.route ?? screen.path,
    lazy: async () => ({ Component: (await load()).default }),
  };
});

const router = createBrowserRouter([
  {
    path: "/login",
    hydrateFallbackElement: fallback,
    lazy: async () => ({ Component: (await import("./pages/LoginPage")).default }),
  },
  {
    path: "/",
    hydrateFallbackElement: fallback,
    element: <ProtectedRoute><Layout /></ProtectedRoute>,
    children: [
      { index: true, element: <Navigate to="/dashboard" replace /> },
      ...routes,
      {
        path: "modules/:moduleId",
        lazy: async () => ({ Component: (await import("./workspace/ModulePanel")).default }),
      },
      ...screens.filter(screen => screen.detailOnly).map((screen): RouteObject => ({
        path: screen.path + "/:entity",
        loader: ({ params }) => redirect(detailPath(screen, params.entity ?? "") ?? "/tenants"),
      })),
    ],
  },
  { path: "*", element: <Navigate to="/dashboard" replace /> },
], { basename });

export default function App() {
  useRealtimeSync();
  return <RouterProvider router={router} />;
}
