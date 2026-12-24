import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { expect, it } from "vitest";
import Breadcrumbs from "./Breadcrumbs";

const topics = "/tenants/public/namespaces/default/topics";
const path = "/tenants/:tenant/namespaces/:namespace/topics/:topic";

function renderPath(initialPath: string) {
    const router = createMemoryRouter(
        [path, path + "/subscriptions", path + "/subscription/:subscription"].map(route => ({
            path: route,
            element: <Breadcrumbs />,
        })),
        { initialEntries: [initialPath] },
    );
    render(<RouterProvider router={router} />);
}

it("links each parent of a subscription and preserves encoded topic names", () => {
    renderPath(topics + "/order%20events/subscription/warehouse");
    expect(screen.getAllByRole("link").map(link => link.getAttribute("href"))).toEqual([
        "/dashboard",
        "/tenants",
        "/tenants/public/namespaces",
        topics,
        topics + "/order%20events",
        topics + "/order%20events/subscriptions",
    ]);
    expect(screen.getByText("warehouse")).toHaveAttribute("aria-current", "page");
});

it("distinguishes a topic named subscriptions from its subscription list", () => {
    renderPath(topics + "/subscriptions");
    expect(screen.getByText("subscriptions")).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("Subscriptions")).toBeNull();
});
