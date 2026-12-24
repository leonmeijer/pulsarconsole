import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import WorkspaceFrame from "./WorkspaceFrame";
import { protocol } from "./registry";

const origin = "https://reports.example.org";
const module = { id: "reports", name: "Reports", protocol, prefix: "/reports", screens: [
    { id: "overview", label: "Overview", path: "overview" },
    { id: "detail", label: "Report", path: "detail", detailOnly: true, object: "id" },
] };
const props = { module, origin, path: "/reports/overview", locale: "nl" as const };

it("waits for the registered guest and resends preferences without navigating it", () => {
    const onRoute = vi.fn();
    const { rerender } = render(<WorkspaceFrame {...props} theme="light" onRoute={onRoute} />);
    const frame = screen.getByTitle("Reports") as HTMLIFrameElement;
    expect(frame.src).toBe(origin + "/reports/overview?embed=fabrica&workspaceProtocol=1");
    const content = frame.contentWindow!;
    const send = vi.spyOn(content, "postMessage").mockImplementation(() => {});
    const receive = (type: string, path?: string, sender = origin) => {
        act(() => {
            window.dispatchEvent(new MessageEvent("message", {
                source: content, origin: sender, data: { app: module.id, protocol, type, path },
            }));
        });
    };
    receive("route-change", "/reports/detail/123");
    receive("ready", undefined, "https://other.example.org");
    expect(onRoute).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(frame.hidden).toBe(true);
    receive("ready");
    expect(frame.hidden).toBe(false);
    expect(send).toHaveBeenCalledWith({ app: "reports", protocol, type: "context", theme: "light", locale: "nl" }, origin);
    receive("route-change", "/other/overview");
    receive("route-change", "/reports/overview?q=unregistered");
    receive("route-change", "/reports/detail/123");
    expect(onRoute.mock.calls).toEqual([["/reports/detail/123"]]);
    rerender(<WorkspaceFrame {...props} theme="dark" onRoute={onRoute} />);
    expect(frame.contentWindow).toBe(content);
    expect(send).toHaveBeenLastCalledWith(expect.objectContaining({ theme: "dark" }), origin);
});

it("rejects unregistered entry points before loading a frame", () => {
    render(<WorkspaceFrame {...props} theme="dark" path="/unknown/page" />);
    expect(screen.getByRole("alert")).toBeVisible();
    expect(screen.queryByTitle("Reports")).toBeNull();
});
