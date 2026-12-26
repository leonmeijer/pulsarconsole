import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { expect, test, vi } from "vitest";
import { FavoritesProvider } from "@/context/FavoritesProvider";
import { server } from "@/test/mocks/server";
import TopicDetailPage from "./TopicDetail";

vi.mock("@/context/AuthContext", () => ({
    useAuth: () => ({ authRequired: false }),
}));

const route = "/tenants/public/namespaces/default/topics/my-topic";
const topicApi = "/api/v1" + route;

function showTopic() {
    render(
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
            <FavoritesProvider>
                <MemoryRouter initialEntries={[route]}>
                    <Routes>
                        <Route path="/tenants/:tenant/namespaces/:namespace/topics/:topic" element={<TopicDetailPage />} />
                    </Routes>
                </MemoryRouter>
            </FavoritesProvider>
        </QueryClientProvider>,
    );
}

test("explains a slow request, then identifies a confirmed broker outage", async () => {
    const request = Promise.withResolvers<void>();
    server.use(http.get(topicApi, async () => {
        await request.promise;
        return HttpResponse.json({ error: { code: "PULSAR_CONNECTION_ERROR" } }, { status: 503 });
    }));
    showTopic();

    try {
        expect(await screen.findByRole("status", {}, { timeout: 6500 })).toHaveTextContent(
            "Topic data is taking longer than usual",
        );
    } finally {
        request.resolve();
    }

    expect(await screen.findByRole("alert")).toHaveTextContent("Pulsar broker unavailable");
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByText(/Topic updated/)).not.toBeInTheDocument();
    server.resetHandlers();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Message Throughput")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
}, 10000);

test("retains previously loaded subscriptions when refreshing fails", async () => {
    showTopic();
    const subscriptions = await screen.findByText(/^Subscriptions \(\d+\)$/);
    server.use(http.get(topicApi + "/subscriptions", () => new HttpResponse(null, { status: 502 })));
    await waitFor(() => expect(screen.getByRole("button", { name: "Refresh topic" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Refresh topic" }));

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("Could not load subscriptions.");
    expect(notice).toHaveTextContent("Showing previously loaded data where available.");
    expect(subscriptions).toBeInTheDocument();
    expect(screen.queryByText("Pulsar broker unavailable")).not.toBeInTheDocument();
});
