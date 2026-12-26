import { expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, render, screen } from "@/test/test-utils";
import { server } from "@/test/mocks/server";
import EventCatalog from "./EventCatalog";

vi.mock("@/context/AuthContext", async () => {
    const { useMockAuth } = await import("@/test/test-utils");
    return { useAuth: useMockAuth };
});

it("finds a consumer and opens the subscription in the right namespace", async () => {
    server.use(http.get("*/api/v1/event-catalog", () => HttpResponse.json({
        environment: "demo", version: "1", digest: "abc", unregistered: [], extraSubscriptions: [],
        topics: [{id:"sales.orders", topic:"persistent://sales/shop/orders", owner:"team", producers:["api"],
            subscriptions:[{name:"warehouse", module:"stock", status:"Waiting", consumers:0, backlog:42, scalers:["shop/stock-scaler"]}]}],
    })));
    render(<EventCatalog/>, {authState:{authRequired:false}});
    fireEvent.click(await screen.findByText("sales.orders"));
    expect(screen.getByText(/42 pending/)).toBeVisible();
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"stock-scaler"}});
    expect(screen.getByText("KEDA · shop/stock-scaler")).toBeVisible();
    expect(screen.getByRole("link",{name:"warehouse"})).toHaveAttribute("href","/tenants/sales/namespaces/shop/topics/orders/subscription/warehouse");
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"other"}});
    expect(screen.getByText(/No matching/)).toBeVisible();
});

it("restricts the catalog to administrators", () => {
    render(<EventCatalog/>, {authState:{authRequired:true,user:null}});
    expect(screen.getByText(/Global administrator/)).toBeVisible();
});

it("keeps a large quarantine out of the route list", async () => {
    server.use(http.get("*/api/v1/event-catalog", () => HttpResponse.json({
        environment: "demo", version: "2", digest: "abc", unregistered: [], extraSubscriptions: [], topics: [],
        quarantine: [2,3].map(n => ({topic: "queue(-worker-DLQ)x" + n, reason: "Recursive DLQ"})),
    })));
    render(<EventCatalog/>, {authState:{authRequired:false}});
    const summary = await screen.findByText("Quarantined names (2)");
    const entry = screen.getByText(/queue.*x2/);
    expect(entry).not.toBeVisible();
    fireEvent.click(summary);
    expect(entry).toBeVisible();
});

it("keeps inventory observations distinct from required subscriptions and escapes invalid names", async () => {
    const topic = "persistent://sales/shop/returns";
    server.use(http.get("*/api/v1/event-catalog", () => HttpResponse.json({
        environment: "demo", version: "2", digest: "abc", unregistered: [], extraSubscriptions: [],
        inventoryAt: "2026-12-25T10:00:00Z", tenants: ["sales"], namespaces: ["sales/shop"],
        quarantine: [{topic: topic + "\u0000", reason: "Invalid name"}],
        topics: [{id:"inventory/sales/shop/returns", registration: "observed", topic, owner:"Unconfirmed", producers:[],
            subscriptions:[{name:"temp/reader", module:"Unconfirmed", observation:"temporary", status:"Unknown", required:false}]}],
    })));
    render(<EventCatalog/>, {authState:{authRequired:false}});
    fireEvent.click(await screen.findByText("returns"));
    expect(screen.getByText(/Inventory · temporary/)).toBeVisible();
    expect(screen.queryByText(/Produced by/)).toBeNull();
    expect(screen.getByText(JSON.stringify(topic + "\u0000"))).toBeVisible();
    expect(screen.getAllByRole("link")).toHaveLength(1);
    fireEvent.change(screen.getByRole("combobox"), {target:{value:"Contract"}});
    expect(screen.getByText(/No matching/)).toBeVisible();
});
