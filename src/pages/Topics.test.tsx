import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { expect, test, vi } from "vitest";
import { FavoritesProvider } from "@/context/FavoritesProvider";
import { mockTopics } from "@/test/mocks/handlers";
import { server } from "@/test/mocks/server";
import TopicsPage from "./Topics";

const route = "/tenants/public/namespaces/default/topics";
const base = "/api/v1" + route;
const permission = vi.hoisted(() => vi.fn());
vi.mock("@/context/AuthContext", () => ({
    useAuth: () => ({ authRequired: true, isAuthenticated: true, checkPermission: permission }),
}));

function show(view = "Table", canCreate = true) {
    permission.mockResolvedValue(canCreate);
    const created = vi.fn();
    const copied = vi.fn();
    const topics = ["events", "events-copy"].map(name => ({
        ...mockTopics[0], msg_in_counter: 0, msg_backlog: 0, name,
    }));
    server.use(
        http.get(base, () => HttpResponse.json({ topics })),
        http.get(base + "/events/partitions", () => HttpResponse.json({ partitions: 4 })),
        http.get(base + "/:name/messages/compose/schema", ({ params }) => HttpResponse.json(
            params.name === "events" ? { type: "NONE", console_schema: true, definition: '{"type":"object"}' } :
                { type: "NONE", revision: "target" }
        )),
        http.post(base, async ({ request }) => {
            created(await request.json());
            return HttpResponse.json({}, { status: 201 });
        }),
        http.put(base + "/:name/messages/compose/schema", async ({ params, request }) => {
            copied(params.name, await request.json());
            return HttpResponse.json({});
        }),
    );
    render(
        <QueryClientProvider client={new QueryClient()}>
            <FavoritesProvider>
                <MemoryRouter initialEntries={[`${route}?view=${view}`]}>
                    <Routes><Route path="/tenants/:tenant/namespaces/:namespace/topics" element={<TopicsPage />} /></Routes>
                </MemoryRouter>
            </FavoritesProvider>
        </QueryClientProvider>,
    );
    return { created, copied };
}

const button = (name: string) => screen.getByRole("button", { name });

test("clones the topic layout and its saved Console schema only after confirmation", async () => {
    const { created, copied } = show();
    fireEvent.click(await screen.findByRole("button", { name: "Clone events" }));
    expect(await screen.findByLabelText("Copy saved JSON Schema")).toBeChecked();
    const input = screen.getByLabelText("New topic name");
    expect(input).toHaveValue("events-copy-2");
    fireEvent.change(input, { target: { value: " events " } });
    expect(button("Clone topic")).toBeDisabled();
    expect(created).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "orders" } });
    fireEvent.click(button("Clone topic"));
    await waitFor(() => expect(copied).toHaveBeenCalledExactlyOnceWith("orders", {
        revision: "target", definition: '{"type":"object"}',
    }));
    expect(created).toHaveBeenCalledExactlyOnceWith({ name: "orders", partitions: 4, persistent: true });
});

test("card view supports cancelling and cloning without the schema", async () => {
    const { created, copied } = show("Cards");
    server.use(http.get(base + "/events/partitions", () => HttpResponse.json({ partitions: 0 })));
    fireEvent.click(await screen.findByRole("button", { name: "Clone events" }));
    fireEvent.click(button("Cancel"));
    expect(created).not.toHaveBeenCalled();
    fireEvent.click(button("Clone events"));
    fireEvent.click(await screen.findByLabelText("Copy saved JSON Schema"));
    fireEvent.click(button("Clone topic"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(created).toHaveBeenCalledExactlyOnceWith({ name: "events-copy-2", partitions: 0, persistent: true });
    expect(copied).not.toHaveBeenCalled();
});

test("reports a partial clone without overwriting an existing schema or repeating creation", async () => {
    const warning = vi.spyOn(toast, "warning");
    const { created, copied } = show();
    server.use(http.get(base + "/events-copy-2/messages/compose/schema", () => HttpResponse.json({ type: "AVRO" })));
    fireEvent.click(await screen.findByRole("button", { name: "Clone events" }));
    await screen.findByLabelText("Copy saved JSON Schema");
    fireEvent.click(button("Clone topic"));
    await waitFor(() => expect(warning).toHaveBeenCalledWith(expect.stringContaining("created"), expect.anything()));
    expect(created).toHaveBeenCalledTimes(1);
    expect(copied).not.toHaveBeenCalled();
    warning.mockRestore();
});

test("read-only users have no create or clone actions", async () => {
    show("Table", false);
    await screen.findByText("events");
    expect(permission).toHaveBeenCalledWith("write", "topic", "public/default");
    expect(screen.queryByRole("button", { name: /Clone|Create Topic/ })).toBeNull();
});
