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
            subscriptions:[{name:"warehouse", module:"stock", status:"Waiting", consumers:0, backlog:42}]}],
    })));
    render(<EventCatalog/>, {authState:{authRequired:false}});
    fireEvent.click(await screen.findByText("sales.orders"));
    expect(screen.getByText(/42 pending/)).toBeVisible();
    expect(screen.getByRole("link",{name:"warehouse"})).toHaveAttribute("href","/tenants/sales/namespaces/shop/topics/orders/subscription/warehouse");
    fireEvent.change(screen.getByRole("searchbox"), {target:{value:"other"}});
    expect(screen.getByText(/No matching/)).toBeVisible();
});

it("restricts the catalog to administrators", () => {
    render(<EventCatalog/>, {authState:{authRequired:true,user:null}});
    expect(screen.getByText(/Global administrator/)).toBeVisible();
});
