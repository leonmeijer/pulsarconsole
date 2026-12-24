import { describe, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { fireEvent, render, screen, within } from "@/test/test-utils";
import { server } from "@/test/mocks/server";
import KnowledgeGraph from "./KnowledgeGraph";

vi.mock("@/context/AuthContext", async () => {
    const { useMockAuth } = await import("@/test/test-utils");
    return { useAuth: useMockAuth };
});

describe("Knowledge graph workspace", () => {
    it("follows a relationship, finds a topic, navigates to its path and switches views", async () => {
        server.use(http.get("*/api/v1/knowledge-graph", ({ request }) => {
            const access = new URL(request.url).searchParams.get("view") === "access";
            return HttpResponse.json({
                environment: "demo", sampled_at: null, truncated: false,
                nodes: access ? [{id:"r",kind:"Role",name:"operator",properties:{}}] : [
                    {id:"ns",kind:"Namespace",name:"default",properties:{}},
                    {id:"t",kind:"Topic",name:"orders",properties:{
                        tenant:"public",namespace:"default",topic:"orders",msgRateIn:"3.5",
                    }},
                ],
                edges: access ? [] : [{source:"ns",predicate:"hasTopic",target:"t"}],
            });
        }));
        render(<KnowledgeGraph/>, {authState:{authRequired:false}});
        const inspector = () => within(screen.getByRole("complementary", {name:"Resource details"}));
        expect(await screen.findByText("3.5/s")).toBeVisible();
        fireEvent.click(inspector().getByRole("button",{name:/Namespace default/}));
        expect(inspector().getByRole("heading",{name:"default"})).toBeVisible();
        const search = screen.getByRole("textbox");
        fireEvent.change(search,{target:{value:"orders"}});
        fireEvent.keyDown(search,{key:"Enter"});
        expect(inspector().getByRole("link")).toHaveAttribute("href","/tenants/public/namespaces/default/topics/orders");
        fireEvent.click(screen.getByRole("radio",{name:"Access"}));
        expect(await screen.findByRole("heading",{name:"operator"})).toBeVisible();
        expect(screen.queryByText("orders")).toBeNull();
    });

    it("keeps the graph closed for restricted users", () => {
        render(<KnowledgeGraph/>, {authState:{authRequired:true,user:null}});
        expect(screen.getByText(/Global administrator access/)).toBeVisible();
        expect(screen.queryByRole("textbox")).toBeNull();
    });
});
