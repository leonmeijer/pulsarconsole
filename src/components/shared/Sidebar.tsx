import { Modules } from "@/workspace/modules";
import { useContext, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import {
    Activity, Boxes, Building2, ChevronsLeft, ChevronsRight, FolderOpen,
    MessageSquare, Settings, Star, Users,
} from "lucide-react";
import { useFavorites } from "@/context/FavoritesContext";
import { useAuth } from "@/context/AuthContext";
import { account, administration, environment, identity, operations, workspace } from "./navigation";

const favoriteIcons = { tenant: Building2, namespace: FolderOpen, topic: MessageSquare, subscription: Users };

export default function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
    const modules = useContext(Modules);
    const { pathname } = useLocation();
    const { favorites, removeFavorite } = useFavorites();
    const { user, authRequired, isAuthenticated } = useAuth();
    const [expanded, setExpanded] = useState(false);
    const admin = user?.is_global_admin || user?.roles?.some(role => role.name === "superuser");
    const available = workspace.filter(item => !["/knowledge-graph", "/event-catalog"].includes(item.path) || !authRequired || user?.is_global_admin);
    const settings = [
        ...(authRequired && isAuthenticated ? account : []),
        ...(authRequired && admin ? identity : []),
        ...(admin || !authRequired ? administration : []),
    ];
    const configuration = pathname === environment.path || pathname.startsWith("/settings/");
    const monitoring = operations.some(item => item.path === pathname);
    const sections = configuration
        ? [["Configuration", [environment]], ["Settings", settings]] as const
        : [["Workspace", available], ["Operations", operations]] as const;
    const foldLabel = expanded ? "Collapse workspaces" : "Expand workspaces";

    return (
        <>
            <nav className="pc-rail" aria-label="Workspaces" data-expanded={expanded}>
                {[
                    { label: "Pulsar", icon: Boxes, path: "/dashboard", active: !configuration && !monitoring },
                    { label: "Operations", icon: Activity, path: "/notifications", active: monitoring },
                    { label: "Settings", icon: Settings, path: environment.path, active: configuration },
                ].map(({ label, icon: Icon, path, active }) => (
                    <Link key={path} to={path} onClick={onNavigate} aria-label={label}
                        title={label} aria-current={active ? "true" : undefined}>
                        <Icon /><span>{label}</span>
                    </Link>
                ))}
                <hr />
                {available.slice(1).map(({ icon: Icon, label, path }) => (
                    <Link key={path} to={path} title={label} aria-label={label} onClick={onNavigate}>
                        <Icon /><span>{label}</span>
                    </Link>
                ))}
                <button title={foldLabel} aria-label={foldLabel} aria-expanded={expanded}
                    onClick={() => setExpanded(!expanded)}>
                    {expanded ? <ChevronsLeft /> : <ChevronsRight />}<span>Collapse</span>
                </button>
            </nav>
            <nav className="pc-nav" aria-label="Main navigation">
                {sections.map(([title, items]) => items.length > 0 && (
                    <div key={title}>
                        <strong>{title}</strong>
                        {items.map(({ path, label, icon: Icon }) => (
                            <NavLink key={path} to={path} onClick={onNavigate}><Icon />{label}</NavLink>
                        ))}
                    </div>
                ))}
                {modules.length > 0 && <div>
                    <strong>Modules</strong>
                    {modules.map(({ module }) => (
                        <NavLink key={module.id} to={"/modules/" + module.id} onClick={onNavigate}>
                            <Boxes />{module.name}
                        </NavLink>
                    ))}
                </div>}
                {favorites.length > 0 && (
                    <details open>
                        <summary>Favorites</summary>
                        {favorites.map(favorite => {
                            const Icon = favoriteIcons[favorite.type];
                            return (
                                <div className="pc-favorite" key={favorite.id}>
                                    <NavLink to={favorite.path} end title={favorite.path} onClick={onNavigate}>
                                        <Icon /><span className="truncate">{favorite.name}</span>
                                    </NavLink>
                                    <button className="pc-icon" aria-label={`Remove ${favorite.name} from favorites`}
                                        onClick={() => removeFavorite(favorite.id)}>
                                        <Star fill="currentColor" />
                                    </button>
                                </div>
                            );
                        })}
                    </details>
                )}
                <div className="pc-bottom">
                    {configuration
                        ? <Link to="/dashboard" onClick={onNavigate}><Boxes />Pulsar</Link>
                        : <>
                            <Link to={environment.path} onClick={onNavigate}><environment.icon />{environment.label}</Link>
                            {settings.length > 0 && <Link to={settings[0].path} onClick={onNavigate}><Settings />Settings</Link>}
                        </>}
                </div>
            </nav>
        </>
    );
}
