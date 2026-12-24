import { render, screen, fireEvent } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Message } from "@/api/types";
import MessageResults from "./MessageResults";

it("searches only loaded messages and preserves byte totals when sorting or filtering", () => {
    const messages: Message[] = [
        { index: 0, redelivery_count: 0, properties: { source: "Billing" }, payload: { type: "text", content: "", size: 0 } },
        { index: 1, redelivery_count: 0, properties: {}, payload: { type: "json", content: { id: "café" }, size: 14 } },
        { index: 2, redelivery_count: 0, properties: {}, payload: { type: "binary", content: "QQ==" } },
    ];
    render(<MessageResults messages={messages}>{m => <p key={m.index}>{m.payload.type}</p>}</MessageResults>);
    expect(screen.getByRole("status")).toHaveTextContent(/^3 of 3 messages$/);
    fireEvent.change(screen.getByLabelText("Sort messages"), { target: { value: "size" } });
    expect(screen.getAllByRole("paragraph").map(p => p.textContent)).toEqual(["json", "text", "binary"]);
    const search = screen.getByRole("searchbox");
    fireEvent.change(search, { target: { value: "CAFÉ" } });
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3 messages · 14 B");
    fireEvent.change(search, { target: { value: "billing" } });
    expect(screen.getByRole("status")).toHaveTextContent("1 of 3 messages · 0 B");
    fireEvent.change(search, { target: { value: "QQ==" } });
    expect(screen.getByText("Export JSON")).toBeDisabled();
});
