import { lazy, Suspense, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Braces, CheckCircle2, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import api from "@/api/client";
import SchemaAssistant from "./payload/SchemaAssistant";
import { composeEndpoint, describe, example, formatSchema, type TopicSchema } from "./payload/topicSchema";
import "@/styles/composer.css";

const JsonPayload = lazy(() => import("./payload/JsonPayload"));

// Offer common keywords while leaving dialect-specific validation to the API.
const keywords = JSON.stringify({
  properties: {
    type: { enum: ["object", "array", "string", "number", "integer", "boolean", "null"] },
    title: { type: "string" }, description: { type: "string" },
    properties: { type: "object", additionalProperties: { $ref: "#" } },
    items: { $ref: "#" }, required: { type: "array", items: { type: "string" } },
    enum: { type: "array" }, additionalProperties: { type: ["boolean", "object"] },
    format: { type: "string" }, pattern: { type: "string" },
    minLength: { type: "integer" }, maxLength: { type: "integer" },
    minimum: { type: "number" }, maximum: { type: "number" },
  },
});

interface Props { tenant: string; namespace: string; topic: string }

export default function TopicSchemaDialog({ tenant, namespace, topic }: Props) {
  const endpoint = composeEndpoint(tenant, namespace, topic);
  const queryClient = useQueryClient();
  const queryKey = ["topic-schema-settings", endpoint];
  const schema = useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get<TopicSchema>(endpoint + "/schema", { signal })).data,
    retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const [open, setOpen] = useState(false);
  const [assistant, setAssistant] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const info = schema.data;
  const editable = !info?.contract_schema && (info?.type === "NONE" || info?.type === "STRING");
  const saved = info?.console_schema ? info.definition ?? "" : "";
  const value = draft ?? saved;

  function changeOpen(next: boolean) {
    if (busy) return;
    setOpen(next);
    setAssistant(false);
    setDraft(null);
    setRemoving(false);
    setError("");
    if (next) void schema.refetch();
  }

  async function save(definition: string | null) {
    if (!info || busy || !editable) return;
    setBusy(true);
    setError("");
    try {
      const result = await api.put<TopicSchema>(endpoint + "/schema", { revision: info.revision, definition });
      queryClient.setQueryData(queryKey, result.data);
      void queryClient.invalidateQueries({ queryKey: ["message-schema", endpoint] });
      toast.success(definition === null ? "Topic schema removed" : "Topic schema saved");
      setOpen(false);
    } catch (reason) {
      setError(describe(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="flex items-center gap-2 border border-border hover:bg-muted"
          title={info?.console_schema ? "Edit saved JSON Schema" : "View or define a topic schema"}>
          {info?.console_schema ? <CheckCircle2 className="text-primary" /> : <Braces />}
          JSON Schema
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm" />
        <Dialog.Content className="pc-composer pc-schema-modal" onEscapeKeyDown={event => {
          if (document.querySelector(".pc-schema-modal .cm-tooltip-autocomplete")) event.preventDefault();
        }} onInteractOutside={event => { if (assistant || (draft !== null && draft !== saved)) event.preventDefault(); }}>
          <div className="pc-compose-row">
            <Dialog.Title><Braces /> Topic schema</Dialog.Title>
            <Dialog.Close aria-label="Close schema editor" disabled={busy}><X /></Dialog.Close>
          </div>
          <code className="break-all text-muted-foreground">persistent://{tenant}/{namespace}/{topic}</code>
          <Dialog.Description>
            {assistant ? "Generate a JSON Schema from a description, then review and edit it before saving."
              : editable ? "Send message uses this schema for suggestions and validation for everyone in this Console environment. The Pulsar registry stays unchanged."
              : info?.contract_schema ? "The event catalog manages this schema." : info ? "Pulsar manages this schema. You can inspect it here." : "Read the schema for this topic."}
          </Dialog.Description>
          {schema.isFetching ? <p role="status">Reading topic schema…</p> :
            schema.isError ? <div role="alert" className="pc-notice pc-error">
              {describe(schema.error)} <button onClick={() => schema.refetch()}>Retry</button>
            </div> : info && (editable && assistant && info.ai_enabled ?
              <SchemaAssistant endpoint={endpoint} revision={info.revision} value={value}
                onBack={() => setAssistant(false)}
                onApply={schema => { setDraft(schema); setError(""); setAssistant(false); }} />
            : editable ? <>
              <div className="pc-compose-row">
                <label htmlFor="pc-schema-definition">JSON Schema</label>
                <div className="pc-compose-row">
                  {!value.trim() && <button onClick={() => { setDraft(example); setError(""); }}>Use example schema</button>}
                  {info.ai_enabled && <button className="pc-schema-ai" disabled={busy || removing}
                    onClick={() => setAssistant(true)}><Sparkles /> AI assistant</button>}
                </div>
              </div>
              {typeof Worker === "undefined" ? (
                <textarea id="pc-schema-definition" rows={12} value={value} disabled={busy}
                  onChange={event => { setDraft(event.target.value); setError(""); }} placeholder={example} />
              ) : (
                <Suspense fallback={<p role="status">Loading schema editor…</p>}>
                  <JsonPayload schemaEditor definition={keywords} locked={busy || removing} value={value}
                    onChange={next => { setDraft(next); setError(""); }} />
                </Suspense>
              )}
              {error && <div role="alert" className="pc-notice pc-error">{error}</div>}
              {removing && <p role="alert">Remove the shared schema? New drafts will use the default message format.</p>}
              <div className="pc-compose-actions">
                {saved && !removing && <button className="mr-auto text-destructive" disabled={busy}
                  onClick={() => { setRemoving(true); setError(""); }}><Trash2 /> Remove schema</button>}
                <button disabled={busy} onClick={() => removing ? setRemoving(false) : changeOpen(false)}>Cancel</button>
                {removing ? <button className="bg-destructive text-destructive-foreground" disabled={busy}
                  onClick={() => save(null)}>Confirm removal</button> :
                  <button className="pc-primary" disabled={busy || !value.trim() || value === saved}
                    onClick={() => save(value)}>{busy ? "Saving…" : "Save schema"}</button>}
              </div>
            </> : <>
              <strong>{info.type} {info.version !== null && "· Version " + info.version}</strong>
              {info.definition && <pre>{formatSchema(info.definition)}</pre>}
            </>)}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
