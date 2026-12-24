import { createRoot } from "react-dom/client";
import { useState } from "react";
import WorkspaceFrame from "../src/workspace/WorkspaceFrame";
import { registeredScreen, type WorkspaceModule } from "../src/workspace/registry";

function ExampleHost({ module }: { module: WorkspaceModule }) {
    const hash = location.hash.slice(1);
    const [entry, setEntry] = useState(registeredScreen(module, hash) ? hash : module.prefix + "/dashboard");
    const [revision, setRevision] = useState(0);
    const [path, setPath] = useState(entry);
    const [theme, setTheme] = useState<"dark" | "light">("dark");
    const [locale, setLocale] = useState<"en" | "nl">("en");
    function report(route: string) {
        setPath(route);
        history.replaceState(null, "", "#" + route);
    }
    const current = registeredScreen(module, path);
    return <>
        <header data-theme={theme}>
            <strong>Workspace · {module.name}</strong>
            <button onClick={() => setLocale(locale === "en" ? "nl" : "en")}>{locale.toUpperCase()}</button>
            <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>{theme === "dark" ? "Light" : "Dark"}</button>
            <a href={path} target="_blank" rel="noopener noreferrer">Open ↗</a>
        </header>
        <nav aria-label="Workspace screens">
            {module.screens.filter(s => !s.detailOnly).map(screen => <button key={screen.id}
                aria-current={(current?.detailOnly ? screen.id === "tenants" : screen === current) ? "page" : undefined}
                onClick={() => { const to = module.prefix + "/" + screen.path; if (entry === to && path !== to) setRevision(v => v + 1); report(to); setEntry(to); }}>
                {screen.label}
            </button>)}
        </nav>
        <main>
            <WorkspaceFrame key={revision} module={module} origin={location.origin} path={entry} theme={theme} locale={locale} onRoute={report} />
        </main>
    </>;
}

const root = createRoot(document.getElementById("host")!);
fetch("/api/v1/integrations/fabrica/manifest")
    .then(response => response.json())
    .then(module => root.render(<ExampleHost module={module} />))
    .catch(() => root.render(<p role="alert">Workspace manifest unavailable</p>));
