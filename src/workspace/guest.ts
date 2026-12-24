import { createContext, useEffect, useState } from "react";
import { trustedOrigin } from "./registry";
import { app, prefix, protocol, readContext, workspacePath } from "./contract";

export const basename = location.pathname === prefix || location.pathname.startsWith(prefix + "/") ? prefix : "/";
const query = new URLSearchParams(location.search);
const requested = (query.get("embed") === "fabrica" && query.get("workspaceProtocol") === "1") ||
    (basename === prefix && history.state?.pulsarGuest === protocol);
const host = window.parent !== window && requested
    ? trustedOrigin(import.meta.env.VITE_FABRICA_ORIGIN || location.origin) : null;

export const Embedded = createContext(false);

export function useWorkspaceGuest() {
    const [context, setContext] = useState<ReturnType<typeof readContext>>(null);
    useEffect(() => {
        if (!host) return;
        const origin = host;
        function receive(event: MessageEvent) {
            const next = readContext(event, window.parent, origin);
            if (!next) return;
            document.documentElement.lang = next.locale;
            setContext(next);
        }
        window.addEventListener("message", receive);
        window.parent.postMessage({ protocol, app, type: "ready" }, origin);
        return () => window.removeEventListener("message", receive);
    }, []);
    return { requested: !!host, context };
}

export function useWorkspaceRoute(embedded: boolean, pathname: string, key: string) {
    useEffect(() => {
        if (!embedded || !host) return;
        // React Router owns the existing history state. Preserve its key, index and user data.
        history.replaceState({ ...history.state, pulsarGuest: protocol }, "");
    }, [embedded, key]);
    useEffect(() => {
        if (!embedded || !host) return;
        const path = workspacePath(pathname);
        if (path) window.parent.postMessage({ protocol, app, type: "route-change", path }, host);
    }, [embedded, pathname]);
}
