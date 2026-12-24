import { describe, expect, it } from "vitest";
import { app, detailPath, prefix, protocol, readContext, screens, workspacePath } from "./contract";
import { registeredScreen, trustedOrigin, protocol as hostProtocol } from "./registry";

const topic = "/tenants/public/namespaces/orders/topics/arrival%20%F0%9F%9A%9A";
const module = { id: app, name: "Pulsar Console", prefix, protocol, screens };

describe("Pulsar workspace", () => {
    it("resolves every registered screen to its own host target", () => {
        expect(protocol).toBe(hostProtocol);
        for (const screen of screens) {
            const route = "/" + (screen.route ?? screen.path).replace(/:\w+/g, "orders");
            const path = workspacePath(route)!;
            expect(registeredScreen(module, path)).toBe(screen);
            if (screen.route) expect(detailPath(screen, path.split("/").at(-1)!)).toBe(route);
        }
    });

    it("keeps Unicode and nested parents, excluding filters from host messages", () => {
        const path = topic + "/subscription/warehouse";
        const reported = workspacePath(path + "?q=private#message")!;
        expect(reported).toMatch(/^\/pulsar\/subscription\/v1\.[a-zA-Z0-9._-]+$/);
        const screen = screens.find(s => s.id === "subscription")!;
        expect(detailPath(screen, reported.split("/").at(-1)!)).toBe(path);
        expect(workspacePath(topic + "a".repeat(165))).toBe("/pulsar/tenants");
    });

    it("does not accept unrelated URLs or malformed entities", () => {
        const screen = screens.find(s => s.id === "namespaces")!;
        for (const value of ["v1.Li4", "v1.Lw", "v1.!!!!", "v1.dA.dA", "other"]) {
            expect(detailPath(screen, value)).toBeNull();
        }
        expect(workspacePath("/login")).toBeNull();
        expect(registeredScreen(module, "/console/dashboard")).toBeUndefined();
        expect(registeredScreen(module, "/pulsar/topic")).toBeUndefined();
        expect(registeredScreen(module, "/pulsar/tenants?q=private")).toBeUndefined();
    });

    it("checks the exact parent, origin, app and protocol before accepting preferences", () => {
        const origin = "https://workspace.example";
        const data = { app, protocol, type: "context", theme: "dark", locale: "nl", roles: ["admin"] };
        const receive = (overrides = {}) => readContext(
            new MessageEvent("message", { origin, source: window, data, ...overrides }), window, origin);
        expect(receive()).toEqual({ theme: "dark", locale: "nl" });
        expect(receive({ source: null })).toBeNull();
        expect(receive({ origin: origin + ".other" })).toBeNull();
        expect(receive({ data: { ...data, app: "desk" } })).toBeNull();
        expect(receive({ data: { ...data, protocol: "other" } })).toBeNull();
        expect(trustedOrigin("*")).toBeNull();
        expect(trustedOrigin("https://*.example")).toBeNull();
        expect(trustedOrigin(origin + "/path")).toBeNull();
        expect(trustedOrigin("http://workspace.example")).toBeNull();
        expect(trustedOrigin("http://127.0.0.1:5182")).toBe("http://127.0.0.1:5182");
    });
});
