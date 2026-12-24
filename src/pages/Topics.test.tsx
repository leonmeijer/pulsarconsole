import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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

type TopicRow = Partial<typeof mockTopics[number]> & { name: string };

function show(view = "Table", canCreate = true, rows: TopicRow[] = [{ name: "events" }, { name: "events-copy" }]) {
    permission.mockResolvedValue(canCreate);
    const created = vi.fn();
    const copied = vi.fn();
    const topics = rows.map(row => ({
        ...mockTopics[0], msg_in_counter: 0, msg_backlog: 0, ...row,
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

test("read-only users have no selection, create, delete or clone actions", async () => {
    show("Table", false);
    await screen.findByText("events");
    expect(permission).toHaveBeenCalledWith("write", "topic", "public/default");
    expect(screen.queryByRole("button", { name: /Clone|Create Topic|Delete/ })).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
});

test("sorts unrounded metrics and combines inclusive column ranges", async () => {
    show("Table", true, [
        { name: "small", storage_size: 1025, msg_rate_in: 0.25 },
        { name: "large", storage_size: 1026, msg_rate_in: 0.5 },
        { name: "other", storage_size: 10, msg_rate_in: 1 },
    ]);
    await screen.findByText("small");
    const names = () => within(screen.getByRole("table")).getAllByRole("link").map(link => link.textContent);
    expect(screen.getAllByText("1.0 KB")).toHaveLength(2);
    fireEvent.click(button("Sort by Storage"));
    expect(names()).toEqual(["large", "small", "other"]);
    fireEvent.click(button("Sort by Storage"));
    expect(names()).toEqual(["other", "small", "large"]);
    fireEvent.click(button("Filters"));
    fireEvent.change(screen.getByLabelText("Storage (bytes) minimum"), { target: { value: "1025" } });
    fireEvent.change(screen.getByLabelText("In / s maximum"), { target: { value: "0.25" } });
    expect(names()).toEqual(["small"]);
    fireEvent.click(button("Clear In / s filter"));
    expect(names()).toEqual(["small", "large"]);
    fireEvent.click(button("Clear all"));
    expect(names()).toHaveLength(3);
});

const selectPage = () => within(screen.getByRole("table")).getByRole("checkbox", { name: "Select all topics on this page" });

test("selects just the current page, preserves other pages and resets selection on filtering", async () => {
    show("Table", true, Array.from({ length: 25 }, (_, i) => ({ name: "event-" + (i + 1) })));
    await screen.findByLabelText("Select event-24");
    fireEvent.click(selectPage());
    expect(screen.getByText("24 selected")).toBeVisible();
    fireEvent.click(button("Next page"));
    fireEvent.click(await screen.findByLabelText("Select event-25"));
    fireEvent.click(button("Delete selected"));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getAllByRole("listitem")).toHaveLength(25);
    fireEvent.click(button("Cancel"));
    fireEvent.click(selectPage());
    expect(screen.getByText("24 selected")).toBeVisible();
    fireEvent.change(screen.getByPlaceholderText("Find topics…"), { target: { value: "event-1" } });
    expect(screen.queryByText("Delete selected")).toBeNull();
    expect(await screen.findByLabelText("Select event-1")).not.toBeChecked();
});

test("requires confirmation, never forces deletion and keeps only failed topics selected", async () => {
    const deleted = vi.fn();
    server.use(http.delete(base + "/:name", ({ params, request }) => {
        deleted(params.name, new URL(request.url).searchParams.get("force"));
        return HttpResponse.json({}, { status: params.name === "events" ? 200 : 409 });
    }));
    show();
    fireEvent.click(await screen.findByLabelText("Select events"));
    expect(selectPage()).toBePartiallyChecked();
    fireEvent.click(selectPage());
    fireEvent.click(button("Delete selected"));
    fireEvent.click(button("Cancel"));
    expect(deleted).not.toHaveBeenCalled();
    fireEvent.click(button("Delete selected"));
    fireEvent.click(button("Delete permanently"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete events-copy");
    expect(deleted.mock.calls).toEqual([["events", "false"], ["events-copy", "false"]]);
    expect(screen.getByLabelText("Select events")).not.toBeChecked();
    expect(screen.getByLabelText("Select events-copy")).toBeChecked();
});

test("checks write access again before deleting selected cards", async () => {
    const deleted = vi.fn();
    server.use(http.delete(base + "/:name", () => { deleted(); return HttpResponse.json({}); }));
    show("Cards");
    fireEvent.click(await screen.findByLabelText("Select events"));
    fireEvent.click(button("Delete selected"));
    permission.mockResolvedValue(false);
    fireEvent.click(button("Delete permanently"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete events");
    expect(deleted).not.toHaveBeenCalled();
});
