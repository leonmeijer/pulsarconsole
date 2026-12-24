import { matchPath } from "react-router-dom";
import registry from "../../backend/app/workspace.json";

export const { prefix, screens, protocol, id: app } = registry;
export type Screen = typeof screens[number];

// Fabrica v1 accepts one URL-safe entity of at most 160 characters per screen.
// Encode each name separately so names with dots, spaces and Unicode round-trip.
function encode(name: string) {
    return btoa(String.fromCharCode(...new TextEncoder().encode(name)))
        .replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function decode(value: string) {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
}

const valid = (name: string) => !!name && name !== "." && name !== ".." && !/[/\\]/.test(name);
const fields = (route: string) => [...route.matchAll(/:(\w+)/g)].map(match => match[1]);

export function workspacePath(pathname: string): string | null {
    if (pathname.length > 4096) return null;
    const path = pathname.split(/[?#]/, 1)[0].replace(/\/$/, "");
    for (const screen of screens) {
        if (!screen.route) {
            if (path === "/" + screen.path) return prefix + path;
            continue;
        }
        const match = matchPath(screen.route, path);
        if (!match) continue;
        const parents: string[] = [];
        try {
            for (const key of fields(screen.route)) {
                const name = decodeURIComponent(match.params[key] ?? "");
                if (!valid(name)) return null;
                parents.push(encode(name));
            }
        } catch { return null; }
        const entity = "v1." + parents.join(".");
        return entity.length <= 160 ? prefix + "/" + screen.path + "/" + entity : prefix + "/tenants";
    }
    return null;
}

export function detailPath(screen: Screen, entity: string): string | null {
    if (!screen.route || !/^v1\.[A-Za-z0-9._-]+$/.test(entity) || entity.length > 160) return null;
    try {
        const names = entity.slice(3).split(".").map(decode);
        if (names.length !== fields(screen.route).length || !names.every(valid)) return null;
        const path = "/" + screen.route.replace(/:\w+/g, () => encodeURIComponent(names.shift()!));
        return workspacePath(path) === prefix + "/" + screen.path + "/" + entity ? path : null;
    } catch { return null; }
}

export function readContext(event: MessageEvent, parent: Window, origin: string) {
    const { data } = event;
    if (event.source !== parent || event.origin !== origin || data?.protocol !== protocol ||
        data.app !== app || data.type !== "context") return null;
    if (data.theme !== "light" && data.theme !== "dark") return null;
    return {
        theme: data.theme as "light" | "dark",
        locale: data.locale === "nl" || data.locale === "de" ? String(data.locale) : "en",
    };
}
