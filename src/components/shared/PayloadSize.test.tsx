import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import PayloadSize from "./PayloadSize";

it("distinguishes an empty payload from an unavailable size", () => {
    const { rerender } = render(<PayloadSize bytes={0} />);
    expect(screen.getByText("0 B")).toBeVisible();
    rerender(<PayloadSize bytes={null} />);
    expect(screen.getByText("Size unknown")).toBeVisible();
});

it("keeps the byte count available when rounding", () => {
    render(<PayloadSize bytes={1536} />);
    expect(screen.getByText("1.5 KB")).toHaveAttribute("title", `Payload: ${(1536).toLocaleString()} bytes`);
});
