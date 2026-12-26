import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RefreshCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import api from "@/api/client";
import { PermissionGate } from "@/components/auth";
import { formatBytes } from "@/lib/format";
import { EmptyState } from "@/vendor/indentia-kit/empty-state";
import { rate } from "./shared/resourceColumns";

interface ScalableTopic {
    properties: Record<string, string>;
    controller?: string;
    incoming: number;
    outgoing: number;
    storage: number;
    auto_scale: { policy?: { enabled: boolean; minSegments: number; maxSegments: number }; blockedReason?: string };
    last_operation?: { operation: string; trigger: string; status: string; at: string } | null;
    segments: Record<string, { state: string; entryBuckets: number; ownerBroker?: string }>;
    subscriptions: Record<string, { type: string; consumers: number; backlog: number; uncovered: number[] }>;
}

const field = "rounded-lg border border-border bg-background px-3 py-2 text-sm";
const primary = "rounded-lg bg-primary text-primary-foreground px-4 py-2 text-sm font-medium disabled:opacity-50";

function parseProperties(value: string) {
    const properties = new Map<string, string>();
    if (!value.trim()) return properties;
    for (const pair of value.split(",")) {
        const split = pair.indexOf("=");
        const key = pair.slice(0, split).trim();
        const entry = pair.slice(split + 1).trim();
        if (split < 1 || !key || !entry || properties.has(key)) {
            toast.error("Use unique key=value pairs separated by commas.");
            return;
        }
        properties.set(key, entry);
    }
    return properties;
}

export default function ScalableTopics({ tenant, namespace }: { tenant: string; namespace: string }) {
    const base = `/api/v1/tenants/${encodeURIComponent(tenant)}/namespaces/${encodeURIComponent(namespace)}/scalable-topics`;
    const prefix = `topic://${tenant}/${namespace}/`;
    const [selected, select] = useState("");
    const [filter, setFilter] = useState("");
    const [draft, setDraft] = useState("");
    const [creating, setCreating] = useState(false);
    const client = useQueryClient();
    const list = useQuery({
        queryKey: [base, "list", filter], retry: false,
        queryFn: async ({ signal }) => (await api.get<string[] | null>(base + filter, { signal })).data,
    });
    const create = useMutation({
        mutationFn: async (body: { name: string; initial_segments: number; properties: Record<string, string> }) =>
            (await api.post<{ full_name: string }>(base, body)).data,
        onSuccess: ({ full_name }) => {
            setCreating(false);
            setDraft("");
            setFilter("");
            select(full_name);
            void client.invalidateQueries({ queryKey: [base, "list"] });
            toast.success("Scalable topic created");
        },
    });
    const current = list.data?.includes(selected) ? selected : list.data?.[0];
    const topic = current?.startsWith(prefix) ? current.slice(prefix.length) : undefined;
    const available = !!list.data && !list.isError;
    return <section className="space-y-5" aria-label="Scalable topics">
        <header className="flex items-center justify-between gap-3 flex-wrap">
            <div><h1 className="text-3xl font-bold">Scalable topics</h1>
                <p className="text-muted-foreground mt-1">Pulsar 5 · {tenant}/{namespace} · Requires v5 clients</p></div>
            <div className="flex items-center gap-3">
                <button aria-label="Refresh scalable topics" className="glass p-3 rounded-xl"
                    onClick={() => client.invalidateQueries({ queryKey: [base] })}><RefreshCcw size={18} /></button>
                {available && <PermissionGate action="write" resourceLevel="topic" resourcePath={tenant + "/" + namespace}>
                    <button className={primary} aria-expanded={creating} disabled={create.isPending}
                        onClick={() => { create.reset(); setCreating(!creating); }}>{creating ? "Cancel" : "Create scalable topic"}</button>
                </PermissionGate>}
            </div>
        </header>
        {list.isPending && <p role="status">Checking the scalable topics API…</p>}
        {list.isError && <p role="alert" className="console-warning">Could not list scalable topics. Check broker access and retry.</p>}
        {list.data === null && <EmptyState title="Scalable topics unavailable"
            description="This namespace requires a Pulsar 5 broker with scalableTopicsEnabled and access to /admin/v2/scalable." />}
        {available && creating && <form className="glass rounded-xl p-4 flex flex-wrap items-end gap-3" onSubmit={event => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const properties = parseProperties(String(data.get("properties")));
            if (properties) create.mutate({ name: String(data.get("topic")).trim(),
                initial_segments: Number(data.get("segments")), properties: Object.fromEntries(properties) });
        }}>
            <label className="grid gap-1 text-sm">Topic name<input className={field} name="topic" required maxLength={128}
                placeholder="orders.v2" pattern="[a-zA-Z][a-zA-Z0-9_.\-]*" /></label>
            <label className="grid gap-1 text-sm">Initial segments<input className={field} name="segments" type="number"
                min={1} max={65536} required defaultValue={1} /></label>
            <label className="grid gap-1 text-sm flex-1">Properties<input className={field} name="properties" placeholder="team=sales, tier=gold" /></label>
            <button disabled={create.isPending} className={primary}>Create</button>
            {create.isError && <p role="alert" className="console-warning">Creation failed. Check the name, segment count and permissions.</p>}
        </form>}
        {(available || filter) && <form className="resource-tools" onSubmit={event => {
            event.preventDefault();
            const properties = parseProperties(draft);
            if (!properties) return;
            const params = new URLSearchParams();
            properties.forEach((value, key) => params.append("property", key + "=" + value));
            setFilter(params.size ? "?" + params.toString() : "");
        }}>
            <input aria-label="Filter by properties" className={field + " flex-1"} placeholder="team=sales, tier=gold"
                value={draft} onChange={event => setDraft(event.target.value)} />
            <button>Apply filter</button>
            {filter && <button type="button" onClick={() => { setDraft(""); setFilter(""); }}>Clear filter</button>}
        </form>}
        {available && list.data?.length === 0 && <EmptyState description={filter ? "Try another property or clear the filter." : "Create a scalable topic to inspect its segments."} title={filter ? "No matching scalable topics" : "No scalable topics yet"} />}
        {available && topic && <div className="grid gap-4 lg:grid-cols-[minmax(12rem,1fr)_3fr] items-start">
            <nav aria-label="Select scalable topic" className="glass rounded-xl p-2 max-h-96 overflow-auto">
                {list.data?.map(name => <button key={name} onClick={() => select(name)} aria-pressed={name === current}
                    className="block rounded-lg text-left break-all w-full p-3 text-sm hover:bg-accent aria-pressed:bg-primary/15 aria-pressed:text-primary">
                    {name.slice(prefix.length)}
                </button>)}
            </nav>
            <TopicInspector key={topic} base={base} topic={topic} path={tenant + "/" + namespace + "/" + topic} />
        </div>}
    </section>;
}

function TopicInspector({ base, topic, path }: { base: string; topic: string; path: string }) {
    const endpoint = base + "/" + encodeURIComponent(topic);
    const { data, isError, refetch } = useQuery({
        queryKey: [base, "stats", topic], retry: false, refetchInterval: 15000,
        queryFn: async ({ signal }) => (await api.get<ScalableTopic>(endpoint, { signal })).data,
    });
    const [name, setName] = useState("");
    const create = useMutation({
        mutationFn: (body: { name: string; type: string }) => api.post(endpoint + "/subscriptions", body),
        onSuccess: () => { setName(""); void refetch(); toast.success("Subscription request accepted"); },
    });
    if (isError) return <p role="alert" className="console-warning">Could not read topic statistics.<button onClick={() => refetch()}>Retry</button></p>;
    if (!data) return <p role="status">Loading topic…</p>;
    const { policy, blockedReason } = data.auto_scale;
    const segments = Object.entries(data.segments);
    const active = segments.filter(([, segment]) => segment.state === "ACTIVE").length;
    const last = data.last_operation;
    const subscriptions = Object.entries(data.subscriptions);
    return <article className="glass rounded-xl p-5 space-y-4 min-w-0 text-sm">
        <h2 className="font-mono break-all text-base">topic://{path}</h2>
        <div className="flex flex-wrap gap-2">{Object.entries(data.properties).map(([key, value]) =>
            <code className="bg-accent rounded px-2 py-1 break-all" key={key}>{key}={value}</code>)}</div>
        <div className="flex flex-wrap gap-x-6 gap-y-2">
            <span>In <b>{rate.format(data.incoming)}/s</b></span><span>Out <b>{rate.format(data.outgoing)}/s</b></span>
            <span>Storage <b>{formatBytes(data.storage)}</b></span>
            {policy && <span>Autoscaling <b>{policy.enabled ? `${policy.minSegments}–${policy.maxSegments} segments` : "Off"}</b></span>}
        </div>
        {blockedReason && <p className="console-warning">{blockedReason}</p>}
        {segments.some(([, segment]) => !segment.ownerBroker) && <p className="console-warning">Some segment statistics are missing. Totals may be incomplete.</p>}
        <h3 className="font-semibold">Segments · {active} active of {segments.length} · Controller {data.controller ?? "unknown"}</h3>
        {last && <p className="text-muted-foreground">Last change · {last.trigger} {last.operation} · {last.status} · {new Date(last.at).toLocaleString()}</p>}
        <div className="resource-table"><table>
            <thead><tr><th>ID</th><th>State</th><th>Entry buckets</th><th>Broker</th></tr></thead>
            <tbody>{segments.map(([id, segment]) => <tr key={id}><td>#{id}</td>
                <td data-label="State">{segment.state}</td><td data-label="Entry buckets">{segment.entryBuckets}</td>
                <td data-label="Broker">{segment.ownerBroker ?? "Unavailable"}</td></tr>)}</tbody>
        </table></div>
        <h3 className="font-semibold">Subscriptions ({subscriptions.length})</h3>
        {subscriptions.map(([key, sub]) => <div key={key} className="flex flex-wrap gap-x-4 gap-y-1">
            <b className="break-all">{key}</b><span>{sub.type}</span><span>{sub.consumers} connected</span>
            <span>{sub.backlog.toLocaleString()} pending</span>
            {!!sub.uncovered.length && <span className="text-amber-600">Uncovered segments {sub.uncovered.join(", ")}</span>}
        </div>)}
        <PermissionGate action="consume" resourceLevel="topic" resourcePath={path}>
            <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
                event.preventDefault();
                create.mutate({ name: name.trim(), type: String(new FormData(event.currentTarget).get("type")) });
            }}>
                <label className="grid gap-1">Subscription name<input className={field} value={name} required maxLength={128}
                    onChange={event => setName(event.target.value)} /></label>
                <label className="grid gap-1">Delivery<select className={field} name="type">
                    <option value="STREAM">Stream · ordered</option><option value="QUEUE">Queue · parallel</option>
                </select></label>
                <button className={primary} disabled={create.isPending || !name.trim() || Object.hasOwn(data.subscriptions, name.trim())}>Add subscription</button>
                {create.isError && <p role="alert" className="console-warning">Could not create subscription. Check its name and your permissions.</p>}
            </form>
        </PermissionGate>
    </article>;
}
