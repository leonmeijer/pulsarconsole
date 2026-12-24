import { useEffect, useRef, useState } from "react";
import { protocol, trustedOrigin, registeredScreen, type WorkspaceModule } from "./registry";

interface Props {
    module: WorkspaceModule;
    origin: string;
    path: string;
    theme: "light" | "dark";
    locale: "nl" | "en" | "de";
    onRoute?: (path: string) => void;
}

/** Mount an independently deployed Workspace v1 guest inside a trusted shell. */
export default function WorkspaceFrame({ module, origin, path, theme, locale, onRoute }: Props) {
    const frame = useRef<HTMLIFrameElement>(null);
    const [attempt, retry] = useState(0);
    const [state, setState] = useState<"connecting" | "ready" | "failed">("connecting");
    const current = useRef({ preferences: { theme, locale }, onRoute });
    useEffect(() => {
        current.current = { preferences: { theme, locale }, onRoute };
    }, [theme, locale, onRoute]);
    const allowed = module.protocol === protocol && trustedOrigin(origin) &&
        /^\/[a-z0-9_-]+$/i.test(module.prefix) && registeredScreen(module, path);
    const standalone = allowed ? origin + path : "";
    const app = module.id;
    useEffect(() => {
        if (!standalone || !frame.current) return;
        const el = frame.current;
        let connected = false;
        setState("connecting");
        const timer = window.setTimeout(() => setState("failed"), 12000);
        const receive = (event: MessageEvent) => {
            const data = event.data;
            if (event.origin !== origin || event.source !== el.contentWindow ||
                data?.protocol !== protocol || data.app !== app) return;
            if (data.type === "ready") {
                clearTimeout(timer);
                connected = true;
                setState("ready");
                el.contentWindow?.postMessage({ protocol, app, type: "context", ...current.current.preferences }, origin);
            }
            if (connected && data.type === "route-change" && registeredScreen(module, data.path)) {
                current.current.onRoute?.(data.path);
            }
        };
        window.addEventListener("message", receive);
        el.src = standalone + "?embed=fabrica&workspaceProtocol=1";
        return () => {
            window.removeEventListener("message", receive);
            clearTimeout(timer);
        };
    }, [app, module, origin, standalone, attempt]);

    useEffect(() => {
        if (frame.current && !frame.current.hidden) {
            frame.current?.contentWindow?.postMessage({ protocol, app, type: "context", theme, locale }, origin);
        }
    }, [theme, locale, origin, app]);

    if (!standalone) return <p role="alert">This workspace screen is unavailable.</p>;
    return <>
        {state === "connecting" && <p role="status">Connecting to {module.name}…</p>}
        {state === "failed" && <div role="alert">
            <p>{module.name} is unavailable.</p>
            <button onClick={() => retry(attempt + 1)}>Retry</button>{" "}
            <a href={standalone} target="_blank" rel="noopener noreferrer">Open separately</a>
        </div>}
        <iframe key={attempt} ref={frame} title={module.name} referrerPolicy="origin" hidden={state !== "ready"}
            style={{ width: "100%", height: "100%", border: 0 }} />
    </>;
}
