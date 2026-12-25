import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { ArrowUpRight, RefreshCcw, Search } from "lucide-react";
import { isAxiosError } from "axios";
import api from "@/api/client";
import { useAuth } from "@/context/AuthContext";

type Reader = {
    name: string; module: string; status: "Connected" | "Waiting" | "Idle" | "Unknown" | "Stale";
    required: boolean; deadLetterTopic?: string; consumers?: number; backlog?: number; sampledAt?: string;
};
type Route = {
    id: string; topic: string; owner: string; producers: string[]; subscriptions: Reader[];
    review?: string; schemaId?: string; sampledAt?: string;
};
type Catalog = {
    environment: string; editUrl?: string; version: string; digest: string; topics: Route[]; schemas: Record<string, object>;
    unregistered: string[]; extraSubscriptions: [string, string][];
};

function topicPath(uri: string) {
    const [tenant, namespace, topic] = uri.slice("persistent://".length).split("/").map(encodeURIComponent);
    return `/tenants/${tenant}/namespaces/${namespace}/topics/${topic}`;
}

function Contracts({ data }: { data: Catalog }) {
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState("All");
    const rows = data.topics.filter(row => {
        const fields = [row.id, row.topic, row.owner, ...row.producers,
            ...row.subscriptions.flatMap(s => [s.name, s.module])];
        return fields.some(field => field.toLowerCase().includes(search.trim().toLowerCase()))
            && (filter === "All" || (filter === "Review" && row.review)
                || row.subscriptions.some(s => s.status === filter));
    });
    const waiting = data.topics.flatMap(row => row.subscriptions).filter(s => s.status === "Waiting");
    return <>
        <div className="flex flex-wrap gap-3 items-center text-sm">
            <label className="flex gap-2 items-center rounded-md border border-border px-3 py-2 flex-1">
                <Search size={16} aria-hidden />
                <input className="min-w-0 w-full bg-transparent" type="search" value={search}
                    placeholder="Search routes, owners or subscriptions" aria-label="Search contracts"
                    onChange={event => setSearch(event.target.value)} />
            </label>
            <select className="bg-background border border-border rounded-md px-3 py-2" aria-label="Contract status"
                value={filter} onChange={event => setFilter(event.target.value)}>
                {["All","Waiting","Review","Unknown","Stale","Connected","Idle"].map(s => <option key={s}>{s}</option>)}
            </select>
            <span role="status">{rows.length} of {data.topics.length} routes</span>
        </div>
        <p className="text-sm text-muted-foreground">
            {waiting.length} subscriptions waiting with backlog and no connected consumer. Check scale-to-zero before intervening.
            {" "}Samples older than five minutes are stale. A missing sample is unknown.
        </p>
        <section className="panel divide-y divide-border" aria-label="Event contracts">
            {!rows.length && <p className="p-4">No matching contracts.</p>}
            {rows.map(row => <details className="p-4" key={row.id}>
                <summary className="cursor-pointer">
                    <strong>{row.id}</strong>
                    <span className="text-xs text-muted-foreground ml-3">{row.owner}</span>
                    {row.review && <span className="ml-3 text-amber-500 text-xs">Review</span>}
                    {row.subscriptions.some(s => s.status === "Waiting") &&
                        <span className="ml-3 text-amber-500 text-xs">Waiting</span>}
                    <code className="block mt-1 text-xs break-all text-muted-foreground">{row.topic}</code>
                </summary>
                <div className="space-y-3 pt-4 text-sm">
                    <Link to={topicPath(row.topic)} className="text-primary">Open topic <ArrowUpRight size={14}/></Link>
                    <p>Produced by {row.producers.join(", ")} · {row.sampledAt
                        ? "Topic sampled " + new Date(row.sampledAt).toLocaleString() : "No topic sample"}</p>
                    {row.review && <p>{row.review}</p>}
                    {row.subscriptions.map(sub => <div key={sub.name} className="border-l-2 border-border pl-3 break-all">
                        <Link className="text-primary" to={topicPath(row.topic) + "/subscription/" + encodeURIComponent(sub.name)}>
                            {sub.name} <ArrowUpRight size={14}/>
                        </Link>
                        <p>{sub.module} · {sub.required ? "Required" : "Optional"} · {sub.status}
                            {sub.backlog != null && ` · ${sub.backlog.toLocaleString()} pending · ${sub.consumers} consumers`}
                            {sub.sampledAt && " · " + new Date(sub.sampledAt).toLocaleString()}</p>
                        {sub.deadLetterTopic && <p className="text-muted-foreground">Dead letter · {sub.deadLetterTopic}</p>}
                    </div>)}
                    {row.schemaId && <details>
                        <summary className="cursor-pointer">JSON Schema · {row.schemaId}</summary>
                        <pre className="overflow-auto p-3 text-xs">{JSON.stringify(data.schemas[row.schemaId], null, 2)}</pre>
                    </details>}
                </div>
            </details>)}
        </section>
        <details className="panel p-4 text-sm">
            <summary className="cursor-pointer">Outside the catalog · {data.unregistered.length} topics · {data.extraSubscriptions.length} subscriptions</summary>
            <p className="my-3">Observed names only. Check ownership and sampling time before changing a subscription.</p>
            {data.unregistered.map(uri => <div className="break-all" key={uri}>{uri}</div>)}
            {data.extraSubscriptions.map(([uri, name]) => <div className="break-all" key={uri + "/" + name}>{uri} · {name}</div>)}
        </details>
    </>;
}

export default function EventCatalog() {
    const { user, authRequired } = useAuth();
    const allowed = !authRequired || !!user?.is_global_admin;
    const { data, error, refetch, isFetching } = useQuery({
        queryKey: ["event-catalog", user?.id],
        queryFn: async ({ signal }) => (await api.get<Catalog>("/api/v1/event-catalog", { signal })).data,
        refetchInterval: 30000, enabled: allowed, retry: false, gcTime: 0,
    });
    return <div className="overview">
        <div className="overview-title">
            <div><h1>Event Catalog</h1>
                {allowed && data && !error && <p title={data.digest}>{data.environment} · v{data.version} · {data.digest.slice(0,12)}</p>}
            </div>
            <div className="refresh-actions">
                {allowed && !error && data?.editUrl && <a className="text-primary" href={data.editUrl} target="_blank" rel="noopener noreferrer">Propose change in GitLab ↗</a>}
                <button onClick={() => void refetch()} disabled={!allowed || isFetching}>
                <RefreshCcw className={isFetching ? "animate-spin" : ""} size={16}/> Refresh
            </button></div>
        </div>
        {!allowed ? <p>Global administrator access is required for this view.</p> :
            error ? <p role="alert">{isAxiosError(error) && error.response?.status === 404
                ? "No event catalog configured for the active broker." : "Could not load the event catalog. Refresh to retry."}</p> :
            data ? <Contracts data={data}/> : <p role="status">Loading contracts…</p>}
    </div>;
}
