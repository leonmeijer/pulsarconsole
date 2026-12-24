import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test, vi } from "vitest";
import { server } from "@/test/mocks/server";
import MessageComposer from "./MessageComposer";

const base = "/api/v1/tenants/public/namespaces/default/topics/events/messages/compose";

function show(ai: boolean) {
  server.use(http.get(base, () => HttpResponse.json({
    type: "NONE", version: null, definition: null, revision: "current", ai_enabled: ai,
  })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MessageComposer tenant="public" namespace="default" topic="events" onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

const button = (name: string) => screen.getByRole("button", { name });

test("validating a draft schema never changes the topic and edits invalidate approval", async () => {
  const validated = vi.fn();
  server.use(http.post(base + "/validate", async ({ request }) => {
    validated(await request.json());
    return HttpResponse.json({ size: 8 });
  }));
  show(false);
  const body = await screen.findByLabelText("Message body");
  expect(screen.queryByText("AI draft")).toBeNull();
  fireEvent.click(button("Use JSON Schema"));
  fireEvent.click(button("Use example schema"));
  fireEvent.change(body, { target: { value: '{"id":1}' } });
  fireEvent.click(button("Validate"));
  await waitFor(() => expect(button("Send message")).toBeEnabled());
  expect(validated).toHaveBeenCalledWith(expect.objectContaining({
    mode: "json", revision: "current", json_schema: expect.stringContaining("integer"),
  }));
  fireEvent.change(body, { target: { value: '{"id":2}' } });
  expect(button("Send message")).toBeDisabled();
});

test("AI produces an editable draft and publishing requires an explicit validated send", async () => {
  const sent = vi.fn();
  server.use(
    http.post(base + "/draft", () => HttpResponse.json({ payload: "example" })),
    http.post(base + "/validate", () => HttpResponse.json({ size: 6 })),
    http.post(base + "/publish", async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json({ message_id: "1:2:3" });
    }),
  );
  show(true);
  fireEvent.change(await screen.findByLabelText("Draft instructions"), { target: { value: "hello" } });
  fireEvent.click(button("Generate draft"));
  const body = await screen.findByDisplayValue("example");
  expect(button("Send message")).toBeDisabled();
  fireEvent.change(body, { target: { value: "edited" } });
  fireEvent.click(button("Validate"));
  await waitFor(() => expect(button("Send message")).toBeEnabled());
  expect(sent).not.toHaveBeenCalled();
  fireEvent.click(button("Send message"));
  expect(await screen.findByText(/Message sent · ID 1:2:3/)).toBeVisible();
  expect(sent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ payload: "edited" }));
  expect(body).toHaveValue("");
  expect(button("Send message")).toBeDisabled();
});

test("the saved topic schema selects JSON automatically and cannot be replaced with a draft", async () => {
  const validated = vi.fn();
  server.use(
    http.get(base, () => HttpResponse.json({
      type: "NONE", version: null, definition: '{"type":"object"}',
      revision: "saved", console_schema: true, ai_enabled: false,
    })),
    http.post(base + "/validate", async ({ request }) => {
      validated(await request.json());
      return HttpResponse.json({ size: 2 });
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MessageComposer tenant="public" namespace="default" topic="events" onClose={vi.fn()} />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("Saved JSON Schema")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Text" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Use JSON Schema" })).toBeNull();
  fireEvent.change(screen.getByLabelText("Message body"), { target: { value: "{}" } });
  fireEvent.click(button("Validate"));
  await waitFor(() => expect(button("Send message")).toBeEnabled());
  expect(validated).toHaveBeenCalledWith(expect.objectContaining({
    mode: "json", revision: "saved", json_schema: null, payload: "{}",
  }));
});
