import { useState } from "react";
import { Link } from "react-router-dom";
import {
    Activity, ArrowRight, ArrowUpRight, Boxes, Building2, CircleAlert,
    Database, Globe, Inbox, Network, Layers3, Pause, Play, RefreshCcw, Server, Users, type LucideIcon,
} from "lucide-react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useDashboardStats, useHealthStatus, queryKeys } from "@/api/hooks";
import type { DashboardStats, HealthStatus, Tenant } from "@/api/types";
import { formatLastRefresh, useAutoRefresh } from "@/hooks/useAutoRefresh";
import { formatBytes } from "@/lib/format";
import { SegmentedControl } from "@/vendor/indentia-kit/segmented-control";
import { Donut } from "@/vendor/indentia-kit/donut";
import { PillMeter } from "@/vendor/indentia-kit/pill-meter";

const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const rate = (n?: number) => n == null ? "—" : number.format(n) + "/s";
const count = (n?: number | null) => n?.toLocaleString() ?? "—";
const bytes = (n?: number | null) => n == null ? "—" : formatBytes(n);
const colors = ["var(--chart-1)", "var(--chart-3)", "var(--chart-2)", "var(--chart-4)", "var(--chart-5)"];

function Status({ health }: { health?: HealthStatus }) {
    const checks = [
        ["Pulsar", health?.pulsar_connection],
        ["IndentiaDB", health?.database_connection],
        ["Scheduler", health?.scheduler_connection],
    ] as const;
    return (
        <div className="cluster-checks">
            <span className="sr-only">Status</span>
            {checks.map(([name, ok]) => (
                <span key={name} data-ok={ok} title={ok == null ? "Unknown" : ok ? "Connected" : "Unavailable"}>
                    {ok === false ? <CircleAlert size={14} /> : <i />}
                    {name}<span className="sr-only">{ok == null ? " unknown" : ok ? " connected" : " unavailable"}</span>
                </span>
            ))}
        </div>
    );
}

function Fact({ icon: Icon, label, value, note, to }: {
    icon: LucideIcon; label: string; value?: number; note: string; to?: string;
}) {
    const body = <>
        <span><Icon size={16} />{label}{to && <ArrowUpRight size={14} className="ml-auto" />}</span>
        <strong>{count(value)}</strong>
        <small>{note}</small>
    </>;
    return to ? <Link to={to}>{body}</Link> : <div>{body}</div>;
}

interface Point { at: number; incoming: number | null; outgoing: number | null }
const windows: Record<string, number> = { "5m": 300, "15m": 900, "1h": 3600 };

function Traffic({ stats, updated }: { stats?: DashboardStats; updated: number }) {
    const [range, setRange] = useState("5m");
    const [samples, setSamples] = useState<Point[]>([]);
    const last = samples.at(-1);
    // Record only completed reads. Leave gaps when polling was paused or disconnected.
    if (stats && updated && updated !== last?.at) {
        const points = samples.filter(p => p.at >= updated - 3_600_000);
        if (last && updated - last.at > 45_000) {
            points.push({ at: last.at + 15_000, incoming: null, outgoing: null });
        }
        points.push({ at: updated, incoming: stats.msg_rate_in, outgoing: stats.msg_rate_out });
        setSamples(points);
    }
    const start = updated - windows[range] * 1000;
    const visible = samples.filter(point => point.at >= start);
    const readings = visible.filter(point => point.incoming !== null).length;
    const idle = visible.every(point => !point.incoming && !point.outgoing);

    return (
        <section className="panel traffic">
            <header><h2>Message Rate</h2>
                <SegmentedControl options={Object.keys(windows)} value={range} onChange={setRange} ariaLabel="Chart range" />
            </header>
            <dl className="traffic-values">
                <div><dt><i />Messages In</dt><dd>{rate(stats?.msg_rate_in)}</dd></div>
                <div><dt><i />Messages Out</dt><dd>{rate(stats?.msg_rate_out)}</dd></div>
                <div><dt>Throughput In</dt><dd>{stats?.throughput_in == null ? "—" : bytes(stats.throughput_in) + "/s"}</dd></div>
                <div><dt>Throughput Out</dt><dd>{stats?.throughput_out == null ? "—" : bytes(stats.throughput_out) + "/s"}</dd></div>
            </dl>
            <div className="traffic-plot">
                {updated > 0 && <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <AreaChart data={visible} margin={{ left: 0, right: 12, top: 10, bottom: 0 }}>
                        <defs>
                            {["in", "out"].map((id, i) => <linearGradient key={id} id={id} x1="0" x2="0" y1="0" y2="1">
                                <stop offset="0%" stopColor={colors[i]} stopOpacity=".32" />
                                <stop offset="100%" stopColor={colors[i]} stopOpacity=".02" />
                            </linearGradient>)}
                        </defs>
                        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 4" />
                        <XAxis type="number" domain={[start, updated]} dataKey="at" axisLine={false} tickLine={false}
                            minTickGap={18} tickFormatter={at => time.format(at)} tickMargin={8} />
                        <YAxis width={34} axisLine={false} tickLine={false} domain={[0, idle ? 1 : "auto"]} tickCount={5} />
                        <Tooltip labelFormatter={at => time.format(Number(at))} contentStyle={{ background: "var(--popover)", borderColor: "var(--border)", borderRadius: 8 }} />
                        {(["incoming", "outgoing"] as const).map((key, i) =>
                            <Area key={key} type="linear" dataKey={key} name={i ? "Out" : "In"} unit="/s" stroke={colors[i]}
                                strokeWidth={2} fill={i ? "url(#out)" : "url(#in)"} isAnimationActive={false}
                                dot={visible.length === 1 ? { r: 3 } : false} />)}
                    </AreaChart>
                </ResponsiveContainer>}
                {idle && <span className="traffic-idle"><Activity size={17} />{updated ? "No traffic in observed samples" : "Waiting for metrics"}</span>}
            </div>
            <p className="panel-caption">This session · {readings} {readings === 1 ? "reading" : "readings"} · messages per second</p>
        </section>
    );
}

function Distribution({ tenants, storage }: { tenants: Tenant[]; storage?: number | null }) {
    const sorted = [...tenants].sort((a, b) => b.topic_count - a.topic_count);
    const slices = sorted.slice(0, 4).map((t, i) => ({ label: t.name, value: t.topic_count, color: colors[i] }));
    if (sorted.length > 4) slices.push({ label: "Other", value: sorted.slice(4).reduce((sum, t) => sum + t.topic_count, 0), color: colors[4] });
    return (
        <section className="panel distribution">
            <header><h2>Topic distribution</h2><Link to="/tenants" aria-label="View tenants"><ArrowUpRight size={17} /></Link></header>
            <Donut data={slices} caption="topics" />
            <p className="panel-caption"><Database size={14} /> Persistent storage <strong>{bytes(storage)}</strong></p>
        </section>
    );
}

export default function DashboardPage() {
    const { isAutoRefreshEnabled, toggleAutoRefresh, refresh, secondsUntilRefresh } = useAutoRefresh({
        interval: 15_000,
        queryKeys: [queryKeys.dashboardStats, queryKeys.healthStatus],
    });
    const statsQuery = useDashboardStats({ paused: true });
    const health = useHealthStatus({ paused: true });
    const stats = statsQuery.data;
    const tenants = stats?.tenantRows ?? [];
    const brokers = stats?.brokerRows ?? [];
    const snapshot = stats?.snapshot;
    const busiest = [...tenants].sort((a, b) => b.msg_rate_in + b.msg_rate_out - a.msg_rate_in - a.msg_rate_out).slice(0, 5);
    const pauseTitle = isAutoRefreshEnabled ? "Pause auto-refresh" : "Enable auto-refresh";
    const timestamp = statsQuery.dataUpdatedAt;

    return (
        <div className="overview">
            <div className="overview-title">
                <div><h1>Dashboard</h1><p>Cluster overview</p></div>
                <Status health={health.isError ? undefined : health.data} />
                <div className="refresh-actions">
                    <span>Updated {timestamp ? formatLastRefresh(new Date(timestamp)) : "—"}</span>
                    <button onClick={toggleAutoRefresh} title={pauseTitle} aria-label={pauseTitle} aria-pressed={!isAutoRefreshEnabled}>
                        {isAutoRefreshEnabled ? <Pause /> : <Play />}{isAutoRefreshEnabled ? secondsUntilRefresh + "s" : "Paused"}
                    </button>
                    <button onClick={refresh} aria-label="Refresh dashboard" disabled={statsQuery.isFetching}>
                        <RefreshCcw className={statsQuery.isFetching ? "animate-spin" : ""} />
                    </button>
                </div>
            </div>
            {(statsQuery.isError || health.isError) && <div role="alert" className="console-warning">
                <CircleAlert size={16} />{statsQuery.isError ? "Unable to update metrics. Displayed values may be stale." : "Service status unavailable."}
                <button onClick={refresh}>Retry</button>
            </div>}
            <section className="overview-facts panel" aria-label="Cluster metrics">
                <Fact icon={Building2} label="Tenants" value={stats?.tenants} note={count(stats?.namespaces) + " namespaces"} to="/tenants" />
                <Fact icon={Layers3} label="Topics" value={stats?.topics} note={count(stats?.subscriptions) + " subscriptions"} />
                <Fact icon={Boxes} label="Producers" value={stats?.producers} note={count(stats?.brokers) + (stats?.brokers === 1 ? " broker" : " brokers")} to="/brokers" />
                <Fact icon={Users} label="Consumers" value={stats?.consumers} note="Connected clients" />
            </section>
            <div className="overview-columns">
                <Traffic stats={stats} updated={timestamp} />
                <Distribution tenants={tenants} storage={stats?.storage_size} />
            </div>
            <section className="panel backlog-panel">
                <div className="backlog-summary" data-busy={!!stats?.backlog_size}>
                    <Inbox size={20} /><h2>Backlog</h2>
                    <strong>{count(stats?.backlog_size)}</strong>
                    <span>{stats?.backlog_size === 0 ? "No pending messages" : "Pending messages"}</span>
                    {snapshot?.sampled_at && <time dateTime={snapshot.sampled_at}>Sampled {time.format(new Date(snapshot.sampled_at))}</time>}
                </div>
                {snapshot?.largest_backlogs.map(item => {
                    const path = [item.tenant, item.namespace, item.topic].map(encodeURIComponent);
                    return <Link key={JSON.stringify(path)} to={`/tenants/${path[0]}/namespaces/${path[1]}/topics/${path[2]}`}>
                        <span>{item.tenant} / {item.namespace} / <b>{item.topic}</b></span>
                        <strong>{count(item.messages)}</strong><ArrowRight size={14} />
                    </Link>;
                })}
                {stats && !snapshot && <p className="panel-caption">Detailed measurements unavailable. Counts use tenant and broker totals.</p>}
            </section>
            <div className="overview-columns">
                <section className="panel tenant-overview">
                    <header><h2>Top Tenants</h2><Link to="/tenants">View All <ArrowRight /></Link></header>
                    <div className="overflow-x-auto">
                        <table><thead><tr><th>Tenant</th><th>Topics owned</th><th>In / s</th><th>Out / s</th><th>Pending</th></tr></thead>
                            <tbody>{busiest.map(t => <tr key={t.name}>
                                <td><Link to={`/tenants/${encodeURIComponent(t.name)}/namespaces`}><Building2 size={15} />{t.name}</Link></td>
                                <td>{count(t.topic_count)}</td><td>{number.format(t.msg_rate_in)}</td>
                                <td>{number.format(t.msg_rate_out)}</td><td>{count(t.total_backlog)}</td>
                            </tr>)}</tbody>
                        </table>
                    </div>
                    {stats && !busiest.length && <p className="panel-caption">No tenants yet</p>}
                </section>
                <section className="panel broker-overview">
                    <header><h2>Active Brokers</h2><Link to="/brokers">View All <ArrowRight /></Link></header>
                    <h3>Broker Resource Usage</h3>
                    {brokers.slice(0, 3).map(b => <div key={b.url}>
                        <Link to="/brokers"><Server size={15} />{b.url}</Link>
                        <PillMeter value={Number(b.cpu_usage.toFixed(1))} label="CPU %" color={colors[0]} />
                        <PillMeter value={Number(b.memory_usage.toFixed(1))} label="Memory %" color={colors[2]} />
                    </div>)}
                    {stats && !brokers.length && <p className="panel-caption">No active brokers</p>}
                </section>
            </div>
            <section className="quick-links">
                <h2>Quick Actions</h2>
                <Link to="/tenants"><Building2 />Manage Tenants</Link>
                <Link to="/brokers"><Server />View Brokers</Link>
                {snapshot && <Link to="/knowledge-graph"><Network />Knowledge Graph</Link>}
                <Link to="/environment"><Globe />Environment</Link>
                <button onClick={refresh}><RefreshCcw />Refresh All</button>
            </section>
        </div>
    );
}
