import { useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import type { Message } from "@/api/types";
import { formatBytes } from "@/lib/format";
import { EmptyState } from "@/vendor/indentia-kit/empty-state";
import { SearchField } from "@/vendor/indentia-kit/search-field";

function matches(message: Message, query: string) {
    const { message_id, key, producer_name, payload } = message;
    const properties = message.properties ?? {};
    if ([message_id, key, producer_name, ...Object.keys(properties), ...Object.values(properties)]
        .some(value => value?.toLowerCase().includes(query))) return true;
    if (payload.type === "binary") return false;
    const text = payload.raw ?? (typeof payload.content === "string" ? payload.content : JSON.stringify(payload.content));
    return text?.toLowerCase().includes(query);
}

function download(messages: Message[]) {
    const file = new Blob([JSON.stringify(messages, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = "pulsar-messages.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

interface Props {
    messages: Message[];
    children: (message: Message) => ReactNode;
}

export default function MessageResults({ messages, children }: Props) {
    const [query, setQuery] = useState("");
    const [type, setType] = useState("all");
    const [order, setOrder] = useState("original");
    const visible = useMemo(() => {
        const search = query.trim().toLowerCase();
        const results = messages.filter(message =>
            (type === "all" || message.payload.type === type) && (!search || matches(message, search)));
        if (order === "size") results.sort((a, b) => (b.payload.size ?? -1) - (a.payload.size ?? -1));
        return results;
    }, [messages, query, type, order]);
    const size = visible.every(m => m.payload.size != null)
        ? visible.reduce((sum, m) => sum + (m.payload.size ?? 0), 0) : null;

    return <div className="space-y-3">
        <div className="message-filter">
            <SearchField shortcut="" placeholder="Search loaded messages…" value={query} onChange={e => setQuery(e.target.value)} />
            <select aria-label="Payload type" value={type} onChange={e => setType(e.target.value)}>
                <option value="all">All types</option>
                <option value="json">JSON</option>
                <option value="text">Text</option>
                <option value="binary">Binary</option>
            </select>
            <select aria-label="Sort messages" value={order} onChange={e => setOrder(e.target.value)}>
                <option value="original">Original order</option>
                <option value="size">Largest first</option>
            </select>
            <span role="status">{visible.length} of {messages.length} messages{size != null && ` · ${formatBytes(size)}`}</span>
            <button type="button" disabled={!visible.length} onClick={() => download(visible)}>
                <Download size={15} /> Export JSON
            </button>
        </div>
        {visible.length ? visible.map(children) :
            <EmptyState icon="search" title="No matching messages" description="Only loaded messages are searched."
                action={<button className="text-primary" onClick={() => { setType("all"); setQuery(""); }}>Clear filters</button>} />}
    </div>;
}
