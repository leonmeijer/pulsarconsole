import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowRight, Building2, ChevronLeft, ChevronRight, FolderOpen, MessageSquare, Star } from "lucide-react";
import { useFavorites, type Favorite } from "@/context/FavoritesContext";
import { EmptyState } from "@/vendor/indentia-kit/empty-state";
import { SearchField } from "@/vendor/indentia-kit/search-field";
import { SegmentedControl } from "@/vendor/indentia-kit/segmented-control";

interface Resource {
    destination: Omit<Favorite, "id">;
    incoming: number;
    outgoing: number;
    backlog: number;
    summary: ReactNode;
    details?: ReactNode;
    actions: ReactNode;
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
const rate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, notation: "compact" });
const pageSize = 24;
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

export default function ResourceExplorer({ kind, items, loading, failed, retry }: Props) {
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
    const reset = () => update({ q: "", filter: "", sort: "" });
    const pinned = ({ type, name, tenant, namespace }: Resource["destination"]) =>
        isFavorite(type, name, tenant, namespace);
    const search = query.trim().toLowerCase();
    const rows = items.filter(row => {
        if (!row.destination.name.toLowerCase().includes(search)) return false;
        if (filter === "favorites") return pinned(row.destination);
        if (filter === "backlog") return row.backlog > 0;
        if (filter === "active") return row.incoming + row.outgoing > 0;
        return true;
    }).sort((a, b) => {
        const diff = order === "backlog" ? b.backlog - a.backlog :
            order === "traffic" ? b.incoming + b.outgoing - a.incoming - a.outgoing : 0;
        return diff || collator.compare(a.destination.name, b.destination.name);
    });
    const pages = Math.ceil(rows.length / pageSize);
    const page = Math.max(1, Math.min(pages, Number.parseInt(params.get("page") || "1", 10) || 1));
    const visible = rows.slice((page - 1) * pageSize, page * pageSize);
    const controls = (row: Resource) => {
        const saved = pinned(row.destination);
        return <div className="resource-actions">
            <button type="button" aria-pressed={saved} onClick={() => toggleFavorite(row.destination)}
                title={saved ? "Remove from favorites" : "Add to favorites"}>
                <Star fill={saved ? "currentColor" : "none"} />
            </button>
            {row.actions}
        </div>;
    };
    const title = ({ destination }: Resource) =>
        <Link className="resource-name" to={destination.path} title={destination.name}>
            <Icon size={17} /><span>{destination.name}</span>
        </Link>;

    if (failed && !items.length) return <EmptyState title={`Could not load ${kind}s`}
        description="Check the active environment and try again." action={<button className="text-primary" onClick={retry}>Retry</button>} />;
    if (loading) return <div className="pc-resources" aria-busy="true">
        {[1, 2, 3].map(i => <div key={i} className="glass h-48 animate-pulse" />)}
    </div>;
    if (!items.length) return <EmptyState title={`No ${kind}s yet`} description={`There are no ${kind}s in this location.`} />;

    return (
        <section className="resource-explorer" aria-label={`Browse ${kind}s`}>
            {failed && <p role="alert" className="console-warning">Refresh failed. Showing the last available results.<button onClick={retry}>Retry</button></p>}
            <div className="resource-tools">
                <SearchField shortcut="" placeholder={`Find ${kind}s…`} value={query} onChange={e => update({ q: e.target.value })} />
                <select aria-label="Filter resources" value={filter} onChange={e => update({ filter: e.target.value })}>
                    <option value="all">All {kind}s</option>
                    <option value="favorites">Favorites</option>
                    <option value="backlog">With backlog</option>
                    <option value="active">With traffic</option>
                </select>
                <select aria-label="Sort resources" value={order} onChange={e => update({ sort: e.target.value })}>
                    <option value="name">Name A–Z</option>
                    <option value="traffic">Highest traffic</option>
                    <option value="backlog">Largest backlog</option>
                </select>
                <span role="status">{rows.length} of {items.length}</span>
                <SegmentedControl ariaLabel="Resource view" options={["Cards", "Table"]} value={view} onChange={view => update({ view })} />
            </div>

            {!visible.length ? <EmptyState icon="search" title={`No matching ${kind}s`} description="Try a different name or filter."
                action={<button className="text-primary" onClick={reset}>Clear filters</button>} />
                : view === "Table" ? (
                    <div className="resource-table">
                        <table>
                            <thead><tr><th>Name</th><th>Details</th><th>In / s</th><th>Out / s</th><th>Backlog</th><th>Actions</th></tr></thead>
                            <tbody>{visible.map(row => (
                                <tr key={row.destination.path}>
                                    <td>{title(row)}</td>
                                    <td><div className="resource-summary">{row.summary}</div>{row.details}</td>
                                    <td>{rate.format(row.incoming)}</td><td>{rate.format(row.outgoing)}</td>
                                    <td data-busy={row.backlog > 0}>{row.backlog.toLocaleString()}</td>
                                    <td>{controls(row)}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                ) : (
                    <div className="pc-resources">
                        {visible.map(row => (
                            <article key={row.destination.path} className="glass pc-resource">
                                <header>{title(row)}{controls(row)}</header>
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
                )}
            {pages > 1 && <div className="page-controls">
                <button aria-label="Previous page" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}><ChevronLeft /></button>
                <span>Page {page} of {pages}</span>
                <button aria-label="Next page" disabled={page === pages} onClick={() => update({ page: String(page + 1) })}><ChevronRight /></button>
            </div>}
        </section>
    );
}
