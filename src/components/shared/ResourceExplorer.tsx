import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Building2, ChevronLeft, ChevronRight, FolderOpen, ListFilter, MessageSquare, Star } from "lucide-react";
import { useFavorites, type Favorite } from "@/context/FavoritesContext";
import { EmptyState } from "@/vendor/indentia-kit/empty-state";
import { SearchField } from "@/vendor/indentia-kit/search-field";
import { SegmentedControl } from "@/vendor/indentia-kit/segmented-control";

import TopicSelection, { type Selection } from "@/components/TopicSelection";
import { ColumnFilters, SortHeading } from "./ResourceColumnControls";
import { columnRanges, commonColumns, rate, topicColumns, type Column, type TopicMetrics } from "./resourceColumns";

interface Resource extends Partial<TopicMetrics> {
    destination: Omit<Favorite, "id">;
    incoming: number;
    outgoing: number;
    backlog: number;
    summary: ReactNode;
    details?: ReactNode;
    properties?: Record<string, string> | null;
    lastPublish?: number | null;
    activity?: "unsubscribed" | "disconnected";
    actions: ReactNode;
    deleteAction?: ReactNode;
}

interface Props {
    kind: "tenant" | "namespace" | "topic";
    items: Resource[];
    loading: boolean;
    failed: boolean;
    retry: () => void;
}

const kinds = {
    tenant: { icon: Building2, action: "View Namespaces" },
    namespace: { icon: FolderOpen, action: "View Topics" },
    topic: { icon: MessageSquare, action: "View Details" },
};
const pageSize = 24;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export default function ResourceExplorer({ kind, items, loading, failed, retry }: Props) {
    const [filtersOpen, setFiltersOpen] = useState(false);
    const { icon: Icon, action } = kinds[kind];
    const { isFavorite, toggleFavorite } = useFavorites();
    const [params, setParams] = useSearchParams();
    const query = params.get("q") || "";
    const filter = params.get("filter") || "all";
    const order = params.get("sort") || "name";
    const view = params.get("view") || (kind === "topic" ? "Table" : "Cards");

    const update = (changes: Record<string, string>) => {
        const next = new URLSearchParams(params);
        next.delete("page");
        for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value);
            else next.delete(key);
        }
        setParams(next, { replace: true, preventScrollReset: true });
    };
    const topics = kind === "topic";
    const columns: Column[] = topics ? [...topicColumns, ...commonColumns] : [...commonColumns];
    const ranges = columnRanges(columns, params);
    const active = ranges.filter(range => range.min !== undefined || range.max !== undefined);
    const reset = () => update({ q: "", filter: "", ...Object.fromEntries(
        columns.flatMap(({ key }) => [[key + "-min", ""], [key + "-max", ""]])
    ) });
    const sortColumn = columns.find(({ key }) => order === key || order === key + "-asc");
    const pinned = ({ type, name, tenant, namespace }: Resource["destination"]) =>
        isFavorite(type, name, tenant, namespace);
    const search = query.trim().toLowerCase();
    const rows = items.filter(row => {
        if (topics && search.includes("=")) {
            const pair = query.trim();
            const split = pair.indexOf("=");
            if (row.properties?.[pair.slice(0, split)] !== pair.slice(split + 1)) return false;
        } else if (!row.destination.name.toLowerCase().includes(search)) return false;
        if (active.some(({ key, min, max }) => {
            const value = row[key] ?? 0;
            return (min !== undefined && value < min) || (max !== undefined && value > max);
        })) return false;
        if (filter === "favorites") return pinned(row.destination);
        if (filter === "backlog") return row.backlog > 0;
        if (filter === "active") return row.incoming + row.outgoing > 0;
        if (topics && (filter === "unsubscribed" || filter === "disconnected")) return row.activity === filter;
        return true;
    }).sort((a, b) => {
        const byName = collator.compare(a.destination.name, b.destination.name);
        if (order === "name-desc") return -byName;
        if (topics && order === "published") return (b.lastPublish ?? 0) - (a.lastPublish ?? 0) || byName;
        if (sortColumn) {
            const delta = (a[sortColumn.key] ?? 0) - (b[sortColumn.key] ?? 0);
            return (order.endsWith("-asc") ? delta : -delta) || byName;
        }
        if (order === "traffic") return b.incoming + b.outgoing - a.incoming - a.outgoing || byName;
        return byName;
    });
    const pages = Math.ceil(rows.length / pageSize);
    const page = Math.max(1, Math.min(pages, Number.parseInt(params.get("page") || "1", 10) || 1));
    const visible = rows.slice((page - 1) * pageSize, page * pageSize);
    const controls = (row: Resource, selection?: Selection) => {
        const saved = pinned(row.destination);
        return <div className="resource-actions">
            <button type="button" aria-pressed={saved} onClick={() => toggleFavorite(row.destination)}
                title={saved ? "Remove from favorites" : "Add to favorites"}>
                <Star fill={saved ? "currentColor" : "none"} />
            </button>
            {selection?.canWrite(row.destination.name) && row.deleteAction}
            {row.actions}
        </div>;
    };
    const title = ({ destination }: Resource, selection?: Selection) =>
        <div className="pc-row-name">{selection?.checkbox(destination.name)}<Link className="resource-name" to={destination.path} title={destination.name}>
            <Icon size={17} /><span>{destination.name}</span>
        </Link></div>;

    if (failed && !items.length) return <EmptyState title={`Could not load ${kind}s`}
        description="Check the active environment and try again." action={<button className="text-primary" onClick={retry}>Retry</button>} />;
    if (loading) return <div className="pc-resources" aria-busy="true">
        {[1, 2, 3].map(i => <div key={i} className="glass h-48 animate-pulse" />)}
    </div>;
    if (!items.length) return <EmptyState title={`No ${kind}s yet`} description={`There are no ${kind}s in this location.`} />;

    const renderResults = (selection?: Selection) => view === "Table" ? (
        <div className="resource-table" data-topics={topics}>
            <table>
                <thead><tr>
                    <SortHeading column={{ key: "name", label: "Name" }} order={order} update={update}>
                        {selection?.checkbox()}
                    </SortHeading>
                    {!topics && <th scope="col">Details</th>}
                    {columns.map(column => <SortHeading key={column.key} column={column} order={order} update={update} />)}
                    <th scope="col">Actions</th>
                </tr></thead>
                <tbody>{visible.map(row => (
                    <tr key={row.destination.path} data-selected={selection?.selected.has(row.destination.name)}>
                        <td>{title(row, selection)}{topics && row.details}</td>
                        {!topics && <td><div className="resource-summary">{row.summary}</div>{row.details}</td>}
                        {columns.map(({ key, label, format }) => {
                            const value = row[key] ?? 0;
                            return <td key={key} data-label={label} data-busy={key === "backlog" && value > 0}
                                title={key === "storage" ? value.toLocaleString() + " bytes" : value.toLocaleString()}>
                                {format ? format(value) : value.toLocaleString()}
                            </td>;
                        })}
                        <td>{controls(row, selection)}</td>
                    </tr>
                ))}</tbody>
            </table>
        </div>
    ) : (
        <div className="pc-resources">
            {visible.map(row => (
                <article key={row.destination.path} className="glass pc-resource" data-selected={selection?.selected.has(row.destination.name)}>
                    <header>{title(row, selection)}{controls(row, selection)}</header>
                    <div className="resource-summary">{row.summary}</div>
                    {row.details}
                    <dl>
                        <div><dt>Msg In</dt><dd>{rate.format(row.incoming)}/s</dd></div>
                        <div><dt>Msg Out</dt><dd>{rate.format(row.outgoing)}/s</dd></div>
                    </dl>
                    <footer>
                        <span data-busy={row.backlog > 0}>Backlog: {row.backlog.toLocaleString()}</span>
                        <Link to={row.destination.path}>{action}<ArrowRight size={14} /></Link>
                    </footer>
                </article>
            ))}
        </div>
    );

    return (
        <section className="resource-explorer" aria-label={`Browse ${kind}s`}>
            {failed && <p role="alert" className="console-warning">Refresh failed. Showing the last available results.<button onClick={retry}>Retry</button></p>}
            <div className="resource-tools">
                <SearchField shortcut="" placeholder={topics ? "Find topics or key=value…" : `Find ${kind}s…`} value={query} onChange={e => update({ q: e.target.value })} />
                <select aria-label="Filter resources" value={filter} onChange={e => update({ filter: e.target.value })}>
                    <option value="all">All {kind}s</option>
                    <option value="favorites">Favorites</option>
                    <option value="backlog">With backlog</option>
                    <option value="active">With traffic</option>
                    {topics && <option value="unsubscribed">Published in 24h · No subscriptions</option>}
                    {topics && <option value="disconnected">Backlog · No connected consumers</option>}
                </select>
                <select aria-label="Sort resources" value={order} onChange={e => update({ sort: e.target.value })}>
                    <option value="name">Name A–Z</option>
                    <option value="name-desc">Name Z–A</option>
                    <option value="traffic">Highest traffic</option>
                    {topics && <option value="published">Last published</option>}
                    {columns.flatMap(({ key, label }) => [
                        <option key={key} value={key}>{label} ↓</option>,
                        <option key={key + "-asc"} value={key + "-asc"}>{label} ↑</option>,
                    ])}
                </select>
                <button type="button" className="pc-filters-toggle" aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen(!filtersOpen)}>
                    <ListFilter /> Filters{active.length > 0 && <b>{active.length}</b>}
                </button>
                <span role="status">{rows.length} of {items.length}</span>
                <SegmentedControl ariaLabel="Resource view" options={["Cards", "Table"]} value={view} onChange={view => update({ view })} />
            </div>

            {filtersOpen && <ColumnFilters ranges={ranges} update={update} />}
            {!!active.length && <div className="pc-filter-chips">
                {active.map(({ key, min, max, label }) => <button key={key} type="button" aria-label={`Clear ${label} filter`}
                    onClick={() => update({ [key + "-min"]: "", [key + "-max"]: "" })}>
                    {label} {min !== undefined && max !== undefined ? `${min}–${max}` : min !== undefined ? `≥ ${min}` : `≤ ${max}`}
                    {key === "storage" && " B"} ×
                </button>)}
                <button type="button" onClick={reset}>Clear all</button>
            </div>}
            {!visible.length ? <EmptyState icon="search" title={`No matching ${kind}s`} description="Try a different name or filter."
                action={<button className="text-primary" onClick={reset}>Clear filters</button>} />
                : topics ? <TopicSelection
                    key={JSON.stringify([items[0].destination.tenant, items[0].destination.namespace, query, filter, active])}
                    tenant={items[0].destination.tenant!} namespace={items[0].destination.namespace!}
                    visible={visible.map(row => row.destination.name)} matches={new Set(rows.map(row => row.destination.name))}
                    table={view === "Table"}>
                    {renderResults}
                </TopicSelection> : renderResults()}
            {pages > 1 && <div className="page-controls">
                <button aria-label="Previous page" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}><ChevronLeft /></button>
                <span>Page {page} of {pages}</span>
                <button aria-label="Next page" disabled={page === pages} onClick={() => update({ page: String(page + 1) })}><ChevronRight /></button>
            </div>}
        </section>
    );
}
