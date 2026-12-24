import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { expect, test, vi } from "vitest";
import { server } from "@/test/mocks/server";
import TopicSchemaDialog from "./TopicSchemaDialog";

const endpoint = "/api/v1/tenants/public/namespaces/default/topics/events/messages/compose/schema";
const original = '{"type":"object"}';
const proposal = '{"type":"object","properties":{"id":{"type":"integer"}}}';
const button = (name: string) => screen.getByRole("button", { name });

async function show(ai: boolean) {
  server.use(http.get(endpoint, () => HttpResponse.json({
    type: "NONE", console_schema: true, definition: original, revision: "v1", ai_enabled: ai,
  })));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TopicSchemaDialog tenant="public" namespace="default" topic="events" />
    </QueryClientProvider>,
  );
  fireEvent.click(button("JSON Schema"));
  await screen.findByDisplayValue(original);
}

test("schema editing works without a configured model", async () => {
  await show(false);
  expect(screen.queryByRole("button", { name: "AI assistant" })).toBeNull();
  expect(screen.getByDisplayValue(original)).toBeEnabled();
});

test("sharing a schema is optional and an AI proposal never saves automatically", async () => {
  const requestDraft = vi.fn();
  const save = vi.fn();
  server.use(
    http.post(endpoint + "/draft", async ({ request }) => {
      requestDraft(await request.json());
      return HttpResponse.json({ definition: proposal });
    }),
    http.put(endpoint, async ({ request }) => {
      save(await request.json());
      return HttpResponse.json({ type: "NONE", definition: proposal, console_schema: true });
    }),
  );
  await show(true);
  fireEvent.click(button("AI assistant"));
  expect(button("Generate schema")).toBeDisabled();
  fireEvent.click(screen.getByLabelText("Include current schema"));
  fireEvent.change(screen.getByLabelText("Describe your message"), { target: { value: "Add id" } });
  fireEvent.click(button("Generate schema"));
  const preview = await screen.findByLabelText("Proposed JSON Schema");
  expect(JSON.parse(preview.textContent!)).toEqual(JSON.parse(proposal));
  expect(requestDraft).toHaveBeenCalledWith({ revision: "v1", prompt: "Add id", definition: null });
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("Use schema"));
  const editor = within(screen.getByRole("dialog")).getByRole("textbox") as HTMLTextAreaElement;
  expect(JSON.parse(editor.value)).toEqual(JSON.parse(proposal));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("Save schema"));
  await screen.findByTitle("Edit saved JSON Schema");
  await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith({ revision: "v1", definition: editor.value }));
});
