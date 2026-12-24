export interface WorkspaceModule {
    id: string;
    name: string;
    prefix: string;
    protocol: string;
    screens: Array<{ id: string; path: string; label: string; detailOnly?: boolean; object?: string }>;
}

// Both the registration and origin must come from the host, never from a guest message.
export function registeredScreen(module: WorkspaceModule, path: unknown) {
    if (typeof path !== "string" || path.length > 2048 || !path.startsWith(module.prefix + "/")) return;
    const relative = path.slice(module.prefix.length + 1);
    return module.screens.find(screen => {
        if (screen.path === relative) return !screen.detailOnly;
        if (!relative.startsWith(screen.path + "/")) return false;
        const id = relative.slice(screen.path.length + 1);
        if (screen.object === "uuid") return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id);
        return screen.object === "id" && /^[a-z0-9][a-z0-9._~-]{0,159}$/i.test(id);
    });
}

export const protocol = "indentia.workspace/1";

export function trustedOrigin(raw: string): string | null {
    try {
        const url = new URL(raw);
        if (url.origin !== raw || !/^[a-z0-9.-]+$|^\[[a-f0-9:]+\]$/i.test(url.hostname)) return null;
        return url.protocol === "https:" || (url.protocol === "http:" &&
            ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) ? raw : null;
    } catch { return null; }
}
