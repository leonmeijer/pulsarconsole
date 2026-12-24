import { Embedded, useWorkspaceRoute } from "@/workspace/guest";
import GlobalSearch from "./GlobalSearch";
import { useContext, useLayoutEffect, useRef, useState } from "react";
import { Outlet, useLocation, useMatch } from "react-router-dom";
import { X } from "lucide-react";
import Sidebar from "./Sidebar";
import Header from "./Header";
import Breadcrumbs from "./Breadcrumbs";
import { AuthEventListener, PendingAccess } from "@/components/auth";
import { useAuth } from "@/context/AuthContext";

export default function Layout() {
    const { isAuthenticated, authRequired, hasAccess, refreshAuth } = useAuth();
    const pending = authRequired && isAuthenticated && !hasAccess;
    const [compact, setCompact] = useState(false);
    const [drawerOpen, setDrawerOpen] = useState(false);
    const drawer = useRef<HTMLDialogElement>(null);
    const canvas = useRef<HTMLElement>(null);
    const { pathname, key } = useLocation();
    const modulePanel = useMatch("/modules/:moduleId");
    const embedded = useContext(Embedded);
    useWorkspaceRoute(embedded && !pending, pathname, key);

    useLayoutEffect(() => {
        drawer.current?.close();
        if (canvas.current) canvas.current.scrollTop = 0;
    }, [pathname]);

    return (
        <div className="pc-shell" data-compact={compact}>
            <AuthEventListener />
            {!embedded && <Header compact={compact} toggle={() => setCompact(!compact)}
                openDrawer={() => { setDrawerOpen(true); drawer.current?.showModal(); }} />}
            <div className="pc-body">
                {!pending && !embedded && (
                    <>
                        <aside className="pc-side">
                            <Sidebar />
                        </aside>
                        <dialog className="pc-drawer" ref={drawer} aria-label="Navigation"
                            onClose={() => setDrawerOpen(false)}>
                            <button className="pc-icon" aria-label="Close navigation" onClick={() => drawer.current?.close()}>
                                <X />
                            </button>
                            {drawerOpen && <Sidebar onNavigate={() => drawer.current?.close()} />}
                        </dialog>
                    </>
                )}
                <main ref={canvas} className="pc-canvas">
                    {pending ? <PendingAccess onRetry={refreshAuth} /> : modulePanel ? <Outlet /> : (
                        <div className="pc-page">
                            {embedded ? <div className="pc-guest-tools">
                                <Breadcrumbs />
                                <GlobalSearch />
                            </div> : <Breadcrumbs />}
                            <Outlet />
                        </div>
                    )}
                </main>
            </div>
            {!embedded && <footer className="pc-footer">
                <a href="https://www.indentia.ai" target="_blank" rel="noopener noreferrer">
                    <img src="/indentia-icon.png" width="15" height="15" alt="" />
                    Indentia Pulsar Console
                </a>
                <span>v2.2</span>
            </footer>}
        </div>
    );
}
