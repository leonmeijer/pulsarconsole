import { lazy, Suspense, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import {
  AlertCircle, ArrowLeft, Braces, CheckCircle2, FileCheck2, Loader2,
  RefreshCcw, Send, Sparkles,
} from "lucide-react";
import { composeEndpoint, describe, example, formatSchema, type TopicSchema } from "./payload/topicSchema";
import api from "@/api/client";
import "@/styles/composer.css";

const JsonPayload = lazy(() => import("./payload/JsonPayload"));

interface Props {
  tenant: string;
  namespace: string;
  topic: string;
  onClose: () => void;
}

function parseProperties(raw: string): Record<string, string> {
  if (!raw.trim()) return {};
  try {
    const properties = JSON.parse(raw);
    if (properties && typeof properties === "object" && !Array.isArray(properties)
      && Object.values(properties).every(item => typeof item === "string")) {
      return properties;
    }
  } catch { /* Handled below. */ }
  throw new Error('Properties must be a JSON object with string values, e.g. {"source":"console"}.');
}

export default function MessageComposer({ tenant, namespace, topic, onClose }: Props) {
  const endpoint = composeEndpoint(tenant, namespace, topic);
  const schema = useQuery({
    queryKey: ["message-schema", endpoint],
    queryFn: async ({ signal }) => (await api.get<TopicSchema>(endpoint, { signal })).data,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
  });
  const [payload, setPayload] = useState("");
  const [key, setKey] = useState("");
  const [properties, setProperties] = useState("");
  const [custom, setCustom] = useState("");
  const [json, setJson] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [busy, setBusy] = useState<"validate" | "publish" | "draft" | null>(null);
  const [error, setError] = useState("");
  const [validated, setValidated] = useState("");
  const [receipt, setReceipt] = useState("");
  const info = schema.data;
  const structured = info?.contract_schema || info?.console_schema || info?.type === "JSON" || info?.type === "AVRO";
  const supported = structured || info?.type === "NONE" || info?.type === "STRING";
  const asJson = structured || json;
  const options = {
    revision: info?.revision,
    mode: asJson ? "json" : "text",
    json_schema: !structured && asJson ? custom.trim() || null : null,
  };
  const valid = validated !== "" && validated === info?.revision;
  const locked = busy !== null || schema.isFetching;
  const bytes = new TextEncoder().encode(payload).length;

  function resetStatus() {
    setError("");
    setValidated("");
    setReceipt("");
  }

  async function run(action: "validate" | "publish" | "draft") {
    if (locked || !info || !supported || (action === "publish" && !valid)) return;
    setBusy(action);
    resetStatus();
    try {
      if (action === "draft") {
        const { data } = await api.post<{ payload: string }>(
          endpoint + "/draft", { ...options, prompt }, { timeout: 35000 },
        );
        setPayload(data.payload);
        return;
      }
      const message = { ...options, payload, key: key || null, properties: parseProperties(properties) };
      if (action === "validate") {
        await api.post(endpoint + "/validate", message);
        setValidated(info.revision);
      } else {
        const { data } = await api.post<{ message_id: string }>(endpoint + "/publish", message);
        setReceipt(data.message_id);
        setPayload("");
      }
    } catch (reason) {
      setError(action === "publish" && isAxiosError(reason) && !reason.response
        ? "Delivery is uncertain. Check Browse before retrying." : describe(reason));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="pc-composer">
      <button className="pc-back" onClick={onClose} disabled={busy === "publish"}>
        <ArrowLeft size={15} /> Back to topic
      </button>
      <header>
        <h1>Send message</h1>
        <p>persistent://{tenant}/{namespace}/{topic}</p>
      </header>
      {schema.isPending && <p role="status">Reading topic schema…</p>}
      {schema.isError && <div role="alert" className="pc-notice pc-error">
        {describe(schema.error)}
        <button onClick={() => schema.refetch()}>Retry</button>
      </div>}
      {info && !schema.isError && (
        <div className="pc-compose-grid">
          <section className="pc-compose-card">
            <div className="pc-compose-row">
              <h2><label htmlFor="pc-payload">Message body</label></h2>
              {structured ? <span className="pc-badge">JSON input</span> : supported && (
                <div className="pc-modes" role="group" aria-label="Message format">
                  {["Text", "JSON"].map((label, index) => (
                    <button key={label} aria-pressed={json === Boolean(index)}
                      disabled={locked} onClick={() => { setJson(Boolean(index)); resetStatus(); }}>
                      {label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <fieldset disabled={locked || !supported} onChange={resetStatus}>
              {asJson && typeof Worker !== "undefined" ? (
                <Suspense fallback={<p role="status">Loading JSON editor…</p>}>
                  <JsonPayload value={payload} definition={structured ? info.definition ?? "" : custom}
                    locked={locked || !supported} onChange={value => { setPayload(value); resetStatus(); }} />
                </Suspense>
              ) : <textarea id="pc-payload" className="pc-payload" spellCheck={false}
                value={payload} onChange={e => setPayload(e.target.value)}
                placeholder={asJson ? '{\n  "id": 42\n}' : "Enter a message…"} />}
              <div className="pc-compose-row pc-caption">
                <span>{asJson ? "JSON" : "UTF-8 text"}</span>
                <span>{bytes.toLocaleString()} bytes / 256 KiB</span>
              </div>
              <label htmlFor="pc-key">Message key <span className="pc-caption">Optional</span></label>
              <input id="pc-key" value={key} maxLength={1024} onChange={e => setKey(e.target.value)}
                placeholder="e.g. order-42" />
              <details>
                <summary>Properties</summary>
                <textarea aria-label="Message properties" rows={3} value={properties}
                  onChange={e => setProperties(e.target.value)} placeholder='{"source":"console"}' />
              </details>
            </fieldset>
            <div aria-live="polite">
              {error && <div role="alert" className="pc-notice pc-error"><AlertCircle />{error}</div>}
              {valid && <div className="pc-notice"><CheckCircle2 />
                {structured || options.json_schema ? "Message matches the schema." :
                  asJson ? "Valid JSON. No schema applied." : "Text and metadata validated."}
              </div>}
              {receipt && <div className="pc-notice"><CheckCircle2 />Message sent · ID {receipt}</div>}
            </div>
            <div className="pc-compose-actions">
              <button onClick={() => run("validate")} disabled={locked || !payload || !supported}>
                {busy === "validate" ? <Loader2 className="animate-spin" /> : <FileCheck2 />} Validate
              </button>
              <button className="pc-primary" onClick={() => run("publish")}
                disabled={locked || !valid || !supported}>
                {busy === "publish" ? <Loader2 className="animate-spin" /> : <Send />} Send message
              </button>
            </div>
          </section>
          <aside>
            <section className="pc-compose-card">
              <div className="pc-compose-row">
                <h2><Braces /> Topic schema</h2>
                <button aria-label="Refresh schema" title="Refresh schema" disabled={locked}
                  onClick={() => { resetStatus(); schema.refetch(); }}><RefreshCcw /></button>
              </div>
              <div className="pc-compose-row">
                <strong>{info.contract_schema ? "Event catalog JSON Schema" : info.console_schema ? "Saved JSON Schema" : info.type === "NONE" ? "No registered schema" : info.type}</strong>
                {info.version !== null && <span className="pc-badge">Version {info.version}</span>}
              </div>
              {info.definition && <pre>{formatSchema(info.definition)}</pre>}
              {!supported ? <p role="alert">Sending {info.type} messages is unsupported.</p> :
                info.contract_schema ? <p>Messages must match the published event contract.</p> : info.console_schema ? <p>All messages sent here must match this topic’s saved schema. Edit it under JSON Schema on the topic page.</p> :
                structured ? <p>Enter a JSON object. Pulsar encodes it using this schema.</p> : (
                  <>
                    <p>Use a JSON Schema for this draft. The topic registry stays unchanged.</p>
                    {asJson ? <>
                      <label htmlFor="pc-spec">JSON Schema <span className="pc-caption">Optional</span></label>
                      <textarea id="pc-spec" rows={8} spellCheck={false} value={custom} disabled={locked}
                        placeholder={example} onChange={e => { setCustom(e.target.value); resetStatus(); }} />
                      {!custom && <button disabled={locked} onClick={() => { setCustom(example); resetStatus(); }}>
                        Use example schema
                      </button>}
                    </> : <button disabled={locked} onClick={() => { setJson(true); resetStatus(); }}>
                      Use JSON Schema
                    </button>}
                  </>
                )}
            </section>
            {info.ai_enabled && supported && (
              <section className="pc-compose-card">
                <h2><Sparkles /> AI draft</h2>
                <p>Only your instructions and schema go to the configured model. Review the draft before sending.</p>
                <textarea aria-label="Draft instructions" rows={3} value={prompt} maxLength={4000}
                  placeholder="Describe an example event…" disabled={locked} onChange={e => setPrompt(e.target.value)} />
                <button onClick={() => run("draft")} disabled={locked || !prompt.trim()}>
                  {busy === "draft" ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  {payload ? "Replace body with AI draft" : "Generate draft"}
                </button>
              </section>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
