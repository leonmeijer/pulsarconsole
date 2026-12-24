import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, Sparkles } from "lucide-react";
import api from "@/api/client";
import { describe, formatSchema } from "./topicSchema";

interface Props {
  endpoint: string;
  revision: string;
  value: string;
  onBack: () => void;
  onApply: (schema: string) => void;
}

export default function SchemaAssistant({ endpoint, revision, value, onBack, onApply }: Props) {
  const [prompt, setPrompt] = useState("");
  const [include, setInclude] = useState(Boolean(value.trim()));
  const [proposal, setProposal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const context = proposal || value;

  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    if (!prompt.trim() || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post<{ definition: string }>(endpoint + "/schema/draft", {
        revision, prompt: prompt.trim(), definition: include ? context : null,
      }, { timeout: 55000, signal: controller.signal });
      const formatted = formatSchema(data.definition);
      setProposal(formatted.length <= 65536 ? formatted : data.definition);
      setInclude(true);
      setPrompt("");
    } catch (reason) {
      if (!controller.signal.aborted) setError(describe(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="pc-schema-assistant">
        <label htmlFor="pc-schema-prompt"><Sparkles />
          {proposal ? "Refine the proposal" : "Describe your message"}
        </label>
        <textarea autoFocus id="pc-schema-prompt" rows={3} maxLength={4000} value={prompt}
          disabled={busy} onChange={event => setPrompt(event.target.value)}
          onKeyDown={event => {
            if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
              event.preventDefault();
              void generate();
            }
          }}
          placeholder={proposal ? "Add an optional delivery date…" :
            "An order with a required orderId, a positive amount and status of new, paid or shipped…"} />
        {context.trim() && <label className="pc-schema-include">
          <input type="checkbox" checked={include} disabled={busy} onChange={event => setInclude(event.target.checked)} />
          {proposal ? "Include this proposal" : "Include current schema"}
        </label>}
        <div className="pc-compose-row">
          <p>Only your instructions{include ? " and the selected schema" : ""} go to the configured model.</p>
          <button type="button" className={proposal ? "" : "pc-primary"} disabled={busy || !prompt.trim()}
            onClick={generate}>{busy ? <Loader2 className="animate-spin" /> : <Sparkles />}
            {busy ? "Generating…" : proposal ? "Refine schema" : "Generate schema"}</button>
        </div>
      </div>
      {error && <div role="alert" className="pc-notice pc-error">{error}</div>}
      {proposal && <>
        <strong role="status">AI proposal · Not saved</strong>
        <pre aria-label="Proposed JSON Schema">{proposal}</pre>
      </>}
      <div className="pc-compose-row">
        <button type="button" onClick={onBack}><ArrowLeft /> Back to editor</button>
        {proposal && <button type="button" className="pc-primary" disabled={busy}
          onClick={() => onApply(proposal)}>Use schema <ArrowRight /></button>}
      </div>
    </>
  );
}
