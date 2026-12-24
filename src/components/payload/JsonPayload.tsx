import { useLayoutEffect, useRef, useState } from "react";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { bracketMatching, foldGutter, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { json } from "@codemirror/lang-json";
import {
  acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, closeCompletion,
  completionKeymap, pickedCompletion, startCompletion, type Completion, type CompletionContext,
} from "@codemirror/autocomplete";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { tags } from "@lezer/highlight";
import { Braces, ListFilter } from "lucide-react";
import { expandTemplate, formatChanges } from "./editing";
import type { Request, Result, Suggestion } from "./language";
import "./payload.css";

interface Props {
  schemaEditor?: boolean;
  value: string;
  definition: string;
  locked: boolean;
  onChange: (value: string) => void;
}

const external = Annotation.define<boolean>();
const protection = new Compartment();
const access = (locked: boolean) => [EditorState.readOnly.of(locked), EditorView.editable.of(!locked)];
const highlighting = HighlightStyle.define([
  { tag: tags.propertyName, color: "var(--primary)" },
  { tag: tags.string, color: "var(--chart-3)" },
  { tag: tags.number, color: "var(--chart-5)" },
  { tag: [tags.bool, tags.null], color: "var(--chart-2)" },
]);

function completion(item: Suggestion): Completion {
  return {
    label: item.label, type: item.property ? "property" : "value", detail: item.detail, info: item.info || undefined,
    apply(view, selected, from, to) {
      if (view.state.readOnly) return;
      const { insert, start, end } = expandTemplate(item.template);
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + start, head: from + end },
        annotations: pickedCompletion.of(selected), userEvent: "input.complete", scrollIntoView: true,
      });
      if (start === end && /[{:[]\s*$/.test(insert.slice(0, start))) startCompletion(view);
    },
  };
}

function formatBody(view: EditorView) {
  if (view.state.readOnly) return false;
  closeCompletion(view);
  view.dispatch({ changes: formatChanges(view.state.doc.toString()), userEvent: "input.format" });
  view.focus();
  return true;
}

function languageClient() {
  let worker: Worker | undefined;
  let timer: number;
  let id = 0;
  const pending = new Map<number, (result: Result) => void>();
  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = undefined;
    pending.forEach(resolve => resolve({ warning: "JSON assistance paused. Check the payload and schema." }));
    pending.clear();
  }
  function request(data: Request): Promise<Result> {
    if (!worker) {
      worker = new Worker(new URL("./language.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }) => {
        pending.get(data.id)?.(data.result);
        pending.delete(data.id);
        if (!pending.size) clearTimeout(timer);
      };
      worker.onerror = stop;
    }
    // A pathological schema must not block editing or publishing.
    if (!pending.size) timer = window.setTimeout(stop, 3000);
    worker.postMessage({ ...data, id: ++id });
    return new Promise(resolve => pending.set(id, resolve));
  }
  return { request, stop };
}

export default function JsonPayload({ value, definition, locked, onChange, schemaEditor = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const latest = useRef({ onChange, definition });
  const client = useRef<ReturnType<typeof languageClient> | null>(null);
  const [notice, setNotice] = useState("");

  useLayoutEffect(() => {
    latest.current = { onChange, definition };
  }, [onChange, definition]);

  useLayoutEffect(() => {
    const language = languageClient();
    client.current = language;
    async function suggest(context: CompletionContext) {
      const { state, pos } = context;
      if (state.readOnly || (!context.explicit && (!state.selection.main.empty ||
        !/[\w".{[:,\s-]$/.test(state.sliceDoc(Math.max(0, pos - 1), pos))))) return null;
      const definition = latest.current.definition;
      const result = await language.request({ text: state.doc.toString(), definition, position: pos });
      if (context.aborted || definition !== latest.current.definition || !result.suggestions?.length) return null;
      return { from: result.from ?? pos, to: result.to, filter: false, options: result.suggestions.map(completion) };
    }
    const view = new EditorView({
      parent: host.current!,
      extensions: [
        json(), history(), lineNumbers(), foldGutter(), indentOnInput(), closeBrackets(), bracketMatching(),
        syntaxHighlighting(highlighting), EditorView.lineWrapping,
        placeholder(schemaEditor ? '{\n  "type": "object"\n}' : '{\n  "id": 42\n}'), protection.of(access(false)),
        EditorView.contentAttributes.of({
          id: schemaEditor ? "pc-schema-definition" : "pc-payload",
          "aria-label": schemaEditor ? "JSON Schema definition" : "Message body", spellcheck: "false",
        }),
        autocompletion({ override: [suggest], activateOnTypingDelay: 90, interactionDelay: 0, defaultKeymap: false }),
        Prec.high(keymap.of([
          { key: "Tab", run: acceptCompletion },
          { key: "Shift-Alt-f", run: formatBody },
          ...completionKeymap, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap,
        ])),
        EditorView.updateListener.of(update => {
          if (update.docChanged && !update.transactions.some(tr => tr.annotation(external))) {
            latest.current.onChange(update.state.doc.toString());
          }
        }),
      ],
    });
    editor.current = view;
    return () => {
      language.stop();
      view.destroy();
      editor.current = null;
    };
  }, [schemaEditor]);

  useLayoutEffect(() => {
    const view = editor.current!;
    closeCompletion(view);
    view.dispatch({ effects: protection.reconfigure(access(locked)) });
  }, [locked, definition]);

  useLayoutEffect(() => {
    const view = editor.current!;
    if (view.state.doc.toString() !== value.replace(/\r\n?/g, "\n")) {
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value }, annotations: external.of(true) });
    }
    let current = true;
    const timeout = window.setTimeout(async () => {
      const result = await client.current!.request({ text: view.state.doc.toString(), definition });
      if (!current) return;
      const diagnostics: Diagnostic[] = (result.problems ?? []).map(problem => ({ ...problem, severity: "error" }));
      view.dispatch(setDiagnostics(view.state, diagnostics));
      const first = diagnostics[0];
      setNotice(result.warning ?? (first ? "Line " + view.state.doc.lineAt(first.from).number + " · " + first.message : ""));
    }, 250);
    return () => { current = false; clearTimeout(timeout); };
  }, [value, definition]);

  return (
    <div className="pc-json">
      <div className="pc-json-bar">
        <button type="button" disabled={locked} title="Show completions (Ctrl+Space)"
          onMouseDown={event => event.preventDefault()} onClick={() => {
            editor.current!.focus();
            startCompletion(editor.current!);
          }}><ListFilter /> Suggest <kbd>Ctrl Space</kbd></button>
        <button type="button" disabled={locked || !value.trim()} title="Format JSON (Shift+Alt+F)"
          onClick={() => formatBody(editor.current!)}><Braces /> Format</button>
      </div>
      <div ref={host} />
      {notice && <div role="status" className="pc-json-issue">{notice}</div>}
    </div>
  );
}
