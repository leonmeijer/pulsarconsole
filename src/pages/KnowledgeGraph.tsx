import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
    ArrowDownLeft, ArrowUpRight, Boxes, Braces, Building2, Check, ChevronRight, Copy,
    FileKey2, FolderOpen, Layers3, Maximize, Minus, Network, Plus, Radio, RefreshCcw,
    Search, Server, Shield, Target, UserRound, Users, Waypoints, X, type LucideIcon,
} from "lucide-react";
import api from "@/api/client";
import { useAuth } from "@/context/AuthContext";
import { formatBytes } from "@/lib/format";
import { SegmentedControl } from "@/vendor/indentia-kit/segmented-control";
import "@/styles/graph.css";

type Entity = { id: string; kind: string; name: string; properties: Record<string, string> };
type Edge = { source: string; predicate: string; target: string };
type Snapshot = {
    environment: string | null;
    sampled_at: string | null;
    nodes: Entity[];
    edges: Edge[];
    truncated: boolean;
};

const types: Record<string, [number, LucideIcon, number]> = {
    Cluster: [0, Boxes, 1], Tenant: [1, Building2, 2], Broker: [1, Server, 4],
    Namespace: [2, FolderOpen, 3], Topic: [3, Layers3, 1], Producer: [4, Radio, 4],
    Subscription: [4, Waypoints, 2], Schema: [4, Braces, 3], Consumer: [5, Users, 5],
    User: [0, UserRound, 1], Role: [1, Shield, 2], Permission: [2, FileKey2, 3],
    ResourceScope: [3, Target, 4],
};
const relation: Record<string, [string, string]> = {
    hasBroker: ["Broker", "Cluster"], hasTenant: ["Allows tenant", "Allowed cluster"],
    hasNamespace: ["Namespace", "Tenant"], hasTopic: ["Topic", "Namespace"],
    hostsTopic: ["Hosts topic", "Hosted by"], hasSubscription: ["Subscription", "Topic"],
    hasConsumer: ["Consumer", "Subscription"], hasProducer: ["Producer", "Publishes to"],
    hasSchema: ["Schema", "Schema for"], hasRole: ["Assigned role", "Assigned to"],
    grantsPermission: ["Grants", "Granted by"], appliesTo: ["Applies to", "Scope of"],
};
const fields: Record<string, string> = {
    tenant: "Tenant", namespace: "Namespace", topic: "Topic", subscription: "Subscription",
    msgRateIn: "Messages in", msgRateOut: "Messages out", msgThroughputIn: "Throughput in",
    msgThroughputOut: "Throughput out", backlogSize: "Backlog", storageSize: "Storage",
    consumerCount: "Consumers", msgBacklog: "Pending messages", cpuUsage: "CPU usage",
    memoryUsage: "Memory usage", directMemoryUsage: "Direct memory", collectedAt: "Observed",
    schemaType: "Format", schemaVersion: "Version", pattern: "Pattern", resourceLevel: "Resource level",
    action: "Action",
};
const time = (stamp: string) => new Date(stamp).toLocaleTimeString();
function display(key: string, value: string) {
    if (key === "collectedAt") return time(value);
    if (key.startsWith("msgRate")) return Number(value).toLocaleString() + "/s";
    if (key.startsWith("msgThroughput")) return formatBytes(Number(value)) + "/s";
    if (key.endsWith("Size")) return formatBytes(Number(value));
    return value;
}
function destination(node: Entity) {
    const {tenant, namespace, topic, subscription} = node.properties;
    if (node.kind === "Broker") return "/brokers";
    if (node.kind === "Tenant") return "/tenants/" + encodeURIComponent(node.name) + "/namespaces";
    if (!tenant || !namespace || !topic) return null;
    const url = "/tenants/" + encodeURIComponent(tenant) + "/namespaces/" + encodeURIComponent(namespace)
        + "/topics/" + encodeURIComponent(topic);
    return subscription ? url + "/subscription/" + encodeURIComponent(subscription) : url;
}
function tint(node: Entity) {
    return { "--node": "var(--chart-" + types[node.kind][2] + ")" } as CSSProperties;
}
function SymbolIcon({ node }: { node: Entity }) {
    const Icon = types[node.kind][1];
    return <span className="kg-symbol" style={tint(node)}><Icon size={16} /></span>;
}
const width = 164, height = 50, gap = 45;
function layout(snapshot: Snapshot, active: string) {
    const {nodes, edges} = snapshot;
    const byId = new Map(nodes.map(node => [node.id, node]));
    const level = (id: string) => types[byId.get(id)!.kind][0];
    const ids = new Set([active]);
    // Neighbours stay readable even when a role has hundreds of grants.
    // The full set is still available in search and in the relationship list.
    if (nodes.length <= 28) nodes.forEach(n => ids.add(n.id));
    else {
        const counts = new Map([[level(active), 1]]);
        for (let depth = 0; depth < 3; depth++) {
            const previous = new Set(ids);
            const next = new Set<string>();
            for (const e of edges) {
                if (previous.has(e.source)) next.add(e.target);
                if (previous.has(e.target)) next.add(e.source);
            }
            const sorted = [...next].sort((a,b) => byId.get(a)!.name.localeCompare(byId.get(b)!.name));
            for (const id of sorted) {
                const col = level(id), count = counts.get(col) ?? 0;
                if (ids.has(id) || count >= 6) continue;
                ids.add(id);
                counts.set(col, count+1);
            }
        }
    }
    const columns = new Map<number, Entity[]>();
    for (const node of nodes) {
        if (!ids.has(node.id)) continue;
        const level = types[node.kind][0];
        if (!columns.has(level)) columns.set(level, []);
        columns.get(level)!.push(node);
    }
    const ordered = [...columns.entries()].sort(([a],[b]) => a-b).map(([,list]) => list);
    const h = Math.max(360, ...ordered.map(list => list.length * 74 + 24));
    const w = ordered.length * (width + gap) - gap + 38;
    const parent = new Map(edges.filter(edge => edge.predicate === "appliesTo").map(edge => [edge.target, edge.source]));
    const positions = new Map<string,{x:number; y:number; node:Entity}>();
    ordered.forEach((list,col) => {
        const step = Math.min(115, (h - 20) / list.length);
        list.sort((a,b) => {
            const originA = positions.get(parent.get(a.id) ?? "");
            const originB = positions.get(parent.get(b.id) ?? "");
            if (originA && originB) return originA.y - originB.y;
            return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
        });
        list.forEach((node,index) => positions.set(node.id, {
            node, x: 19 + col * (width + gap),
            y: h/2 + (index - (list.length - 1)/2) * step - height/2,
        }));
    });
    const lines = edges.filter(e => positions.has(e.source) && positions.has(e.target))
        .map(e => {
            const a = positions.get(e.source)!, b = positions.get(e.target)!;
            const x1 = a.x+width, x2 = b.x, y1 = a.y+height/2, y2 = b.y+height/2;
            const rail = y1 <= h/2 ? 10 : h - 10;
            const d = e.predicate === "hostsTopic" && x2 - x1 > width
                ? `M ${x1} ${y1} C ${x1+50} ${y1} ${x1+15} ${rail} ${x1+75} ${rail} H ${x2-42}
                    C ${x2-15} ${rail} ${x2-32} ${y2} ${x2} ${y2}`
                : `M ${x1} ${y1} C ${x1+28} ${y1} ${x2-28} ${y2} ${x2} ${y2}`;
            return { ...e, d, lit: e.source === active || e.target === active };
        }).sort((a,b) => Number(a.lit)-Number(b.lit));
    return {positions, lines, w, h};
}

interface Selection { data: Snapshot; selected: Entity; choose: (id:string) => void }
function Diagram({data,selected,choose}: Selection) {
    const frame = useRef<HTMLDivElement>(null);
    const [bounds, setBounds] = useState({w:800,h:500});
    const [zoom,setZoom] = useState(1);
    const {positions, lines, w, h} = useMemo(() => layout(data,selected.id), [data,selected.id]);
    const fit = Math.min(1.16, bounds.w/w, bounds.h/h);
    const scale = Math.max(0.78, fit) * zoom;
    useLayoutEffect(() => {
        const panel = frame.current;
        if (!panel || typeof ResizeObserver === "undefined") return;
        const observer = new ResizeObserver(([entry]) => setBounds({w:entry.contentRect.width,h:entry.contentRect.height}));
        observer.observe(panel);
        return () => observer.disconnect();
    }, []);
    useLayoutEffect(() => {
        const panel = frame.current, pos = positions.get(selected.id);
        if (!panel || !pos) return;
        panel.scrollLeft = (pos.x+width/2)*scale - bounds.w/2;
        panel.scrollTop = (pos.y+height/2)*scale - bounds.h/2;
    }, [positions, selected.id, scale, bounds]);
    return <div className="kg-diagram">
        <div className="kg-scroll" ref={frame} role="group" aria-label="Resource graph">
            <div className="kg-sheet" style={{width:w*scale,height:h*scale}}>
                <div className="kg-world" style={{width:w,height:h,transform:"scale("+scale+")"}}>
                    <svg width={w} height={h} aria-hidden="true">
                        {lines.map(e => <path key={e.source+e.predicate+e.target} d={e.d}
                            className={e.lit ? "kg-lit" : ""} strokeDasharray={e.predicate === "hostsTopic" ? "4 4" : undefined} />)}
                    </svg>
                    {[...positions.values()].map(({node,x,y}) => <button key={node.id} className="kg-node"
                        style={{...tint(node),left:x,top:y,width,height}} aria-pressed={node.id===selected.id}
                        onClick={() => choose(node.id)} title={node.kind+" · "+node.name}>
                        <SymbolIcon node={node} /><span>
                            <small>{node.kind === "ResourceScope" ? "Resource scope" : node.kind}</small>
                            <b>{node.kind === "ResourceScope" ? [node.properties.resourceLevel,node.name].join(" · ") : node.name}</b>
                        </span>
                    </button>)}
                </div>
            </div>
        </div>
        <div className="kg-controls">
            <span>{positions.size} of {data.nodes.length} resources</span>
            <button aria-label="Zoom out" disabled={zoom<=0.5} onClick={() => setZoom(Math.max(.5,zoom-.2))}><Minus /></button>
            <button aria-label="Fit graph" title="Fit graph" onClick={() => setZoom(fit/Math.max(0.78,fit))}><Maximize /></button>
            <button aria-label="Zoom in" disabled={zoom>=1.8} onClick={() => setZoom(Math.min(1.8,zoom+.2))}><Plus /></button>
        </div>
    </div>;
}

function Details({data,selected,choose}: Selection) {
    const [copy,setCopy] = useState("");
    const [filter,setFilter] = useState("");
    const byId = new Map(data.nodes.map(n => [n.id,n]));
    const links = data.edges.filter(e => e.source===selected.id || e.target===selected.id);
    const visible = links.filter(edge => {
        const other = byId.get(edge.source===selected.id ? edge.target : edge.source)!;
        return (other.kind+" "+other.name).toLowerCase().includes(filter.trim().toLowerCase());
    });
    const to = destination(selected);
    return <aside className="kg-details" aria-label="Resource details">
        <div className="kg-heading"><SymbolIcon node={selected} /><div><small>{selected.kind}</small><h2>{selected.name}</h2></div></div>
        <div className="kg-action">
            {to && <Link to={to}>Open {selected.kind.toLowerCase()} <ArrowUpRight size={14}/></Link>}
            <button title={selected.id} onClick={async () => {
                try { await navigator.clipboard.writeText(selected.id); setCopy("Copied"); }
                catch { setCopy("Select IRI below"); }
            }}>{copy === "Copied" ? <Check size={13}/> : <Copy size={13}/>}{copy || "Copy IRI"}</button>
        </div>
        {copy === "Select IRI below" && <code>{selected.id}</code>}
        <dl>{Object.entries(fields).filter(([key]) => key in selected.properties).map(([key,title]) =>
            <div key={key}><dt>{title}</dt><dd>{display(key,selected.properties[key])}</dd></div>)}</dl>
        <h3>Relationships <span>{links.length}</span></h3>
        {links.length === 0 && <p>No relationships in this snapshot.</p>}
        {links.length > 6 && <input className="kg-related" aria-label="Filter relationships"
            placeholder="Filter relationships" value={filter} onChange={event => setFilter(event.target.value)} />}
        {links.length > 0 && !visible.length && <p>No matching relationships.</p>}
        {visible.map(edge => {
            const outgoing = edge.source===selected.id;
            const other = byId.get(outgoing ? edge.target : edge.source)!;
            const Direction = outgoing ? ArrowUpRight : ArrowDownLeft;
            return <button className="kg-link" key={edge.predicate+other.id} onClick={() => choose(other.id)} title={edge.predicate}>
                <SymbolIcon node={other} /><span><small><Direction size={12}/>{relation[edge.predicate][outgoing ? 0 : 1]}</small>
                <b>{other.name}</b></span><ChevronRight size={14}/></button>;
        })}
    </aside>;
}

function Explorer({data}: {data:Snapshot}) {
    const [query,setQuery]=useState("");
    const [id,setId]=useState("");
    const selected=data.nodes.find(n=>n.id===id) ?? data.nodes.find(n=>n.kind==="Topic")
        ?? data.nodes.find(n=>n.kind==="User") ?? data.nodes[0];
    const matches=data.nodes.filter(n=>[n.name,n.kind,...Object.values(n.properties)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
    const choose=(key:string)=>{setId(key);setQuery("");};
    if (!selected) return <div className="kg-message"><Network />
        {data.environment ? "No resources in this snapshot. Waiting for the next collection." : "Select an active environment to see its graph."}</div>;
    return <>
        <div className="kg-search">
            <Search size={16}/><input aria-label="Find a resource" placeholder="Find a resource or type" value={query}
              onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
                  if(event.key==="Escape") setQuery("");
                  if(event.key==="Enter" && matches.length) choose(matches[0].id);
              }}/>
            {query && <><button aria-label="Clear search" onClick={()=>setQuery("")}><X size={15}/></button>
                <div className="kg-results">
                    <small>{matches.length} matches</small>
                    {matches.slice(0,100).map(n=><button key={n.id} onClick={()=>choose(n.id)}>
                        <SymbolIcon node={n}/><span><b>{n.name}</b><small>{[n.kind,n.properties.tenant,n.properties.namespace,n.properties.resourceLevel].filter(Boolean).join(" · ")}</small></span>
                    </button>)}
                    {matches.length>100 && <small>Refine your search to see more results.</small>}
                </div></>}
        </div>
        <div className="kg-layout">
            <Diagram data={data} selected={selected} choose={choose}/>
            <Details key={selected.id} data={data} selected={selected} choose={choose}/>
        </div>
    </>;
}

export default function KnowledgeGraph() {
    const {user,authRequired}=useAuth();
    const [view,setView]=useState("Topology");
    const allowed=!authRequired || !!user?.is_global_admin;
    const {data,isError,isFetching,refetch}=useQuery({
        queryKey:["knowledge-graph",view,user?.id],
        queryFn:async ()=>(await api.get<Snapshot>("/api/v1/knowledge-graph",{params:{view:view.toLowerCase()}})).data,
        refetchInterval:30_000, enabled:allowed, retry:1, gcTime:0,
    });
    return <div className="overview kg">
        <div className="overview-title">
            <div><h1>Knowledge Graph</h1><p>{data?.environment ?? "Pulsar"} · {data?.nodes.length ?? 0} resources · {data?.edges.length ?? 0} relationships</p></div>
            <div className="refresh-actions">
                {data?.sampled_at && <span>Observed {time(data.sampled_at)}</span>}
                <button aria-label="Refresh graph" onClick={()=>void refetch()} disabled={!allowed||isFetching}><RefreshCcw className={isFetching?"animate-spin":""}/></button>
            </div>
        </div>
        {!allowed ? <p>Global administrator access is required for this view.</p> :
        <section className="panel kg-panel">
            <div className="kg-switch"><SegmentedControl options={["Topology","Access"]} value={view} onChange={setView} ariaLabel="Graph view"/></div>
            {isError ? <p role="alert" className="kg-message">Could not load the graph. Use refresh to retry.</p> :
                data ? <Explorer data={data} key={view+data.environment}/> : <p className="kg-message">Loading graph…</p>}
            {data?.truncated && <p role="status">Partial snapshot. The graph reached the display limit.</p>}
        </section>}
        <div className="kg-foot"><Network size={14}/>{view==="Access"
            ? "Explicit grants for this environment. Effective permissions also depend on console policy."
            : "Select a resource to inspect it. Dashed lines show which broker hosts each topic."}</div>
    </div>;
}
