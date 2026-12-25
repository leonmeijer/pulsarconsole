import { appPath } from "@/deployment";
import { Globe, Menu, PanelLeft, UserPlus } from "lucide-react";
import { Link } from "react-router-dom";
import { useEnvironments, useActivateEnvironment, usePendingUsersCount } from "@/api/hooks";
import { toast } from "sonner";
import NotificationDropdown from "./NotificationDropdown";
import GlobalSearch from "./GlobalSearch";
import ThemeSwitch from "./ThemeSwitch";
import { UserMenu } from "@/components/auth";
import { useAuth } from "@/context/AuthContext";

export default function Header({ compact, toggle, openDrawer }: { compact: boolean; toggle: () => void; openDrawer: () => void }) {
    const { hasAccess, authRequired, user } = useAuth();
    const { data: environments, isLoading } = useEnvironments();
    const activateEnvironment = useActivateEnvironment();
    const { count: pendingUsersCount } = usePendingUsersCount();

    const activeEnv = environments?.find(env => env.is_active);

    // Don't show full header for users without access
    const showFullHeader = !authRequired || hasAccess;

    // Check if current user is a superuser
    const isSuperuser = user?.roles?.some(role => role.name === 'superuser') ?? false;

    const handleEnvChange = async (e: React.ChangeEvent<HTMLSelectElement>) => {
        const name = e.target.value;
        if (!name || name === activeEnv?.name) return;

        try {
            await activateEnvironment.mutateAsync(name);
            toast.success(`Switched to ${name}`);
            // Reload page to refresh all data
            window.location.reload();
        } catch {
            toast.error("Failed to switch environment");
        }
    };

    // Minimal header for users pending access - only show user menu for logout
    if (!showFullHeader) {
        return (
            <header className="pc-head justify-end">
                <UserMenu />
            </header>
        );
    }

    return (
        <header className="pc-head">
            <button className="pc-icon pc-mobile" aria-label="Open navigation" onClick={openDrawer}><Menu /></button>
            <Link to="/dashboard" className="pc-brand" aria-label="Pulsar Console">
                <img src={appPath("/favicon.svg")} width="28" height="28" alt="" />
                <span>Pulsar Console</span>
            </Link>
            <button className="pc-icon pc-fold" aria-label="Toggle navigation" aria-expanded={!compact} onClick={toggle}>
                <PanelLeft />
            </button>
            <div className="pc-environment">
                <Globe size={16} />
                {environments?.length ? (
                    <select aria-label="Environment" value={activeEnv?.name || ""} onChange={handleEnvChange}
                        disabled={activateEnvironment.isPending || isLoading}>
                        {!activeEnv && <option value="" disabled>Select environment</option>}
                        {environments.map(env => <option key={env.id} value={env.name}>{env.name}</option>)}
                    </select>
                ) : <span>{isLoading ? "Loading…" : "No environment"}</span>}
            </div>
            <GlobalSearch />
            <div className="pc-tools">
                {/* Pending Users Alert - Only visible to superusers */}
                {isSuperuser && pendingUsersCount > 0 && (
                    <Link
                        to="/settings/users"
                        className="relative p-2.5 rounded-full hover:bg-white/5 group transition-all active:scale-95"
                        title={`${pendingUsersCount} user${pendingUsersCount > 1 ? 's' : ''} awaiting approval`}
                    >
                        <UserPlus
                            size={20}
                            className="text-yellow-500 group-hover:text-yellow-400 transition-colors"
                        />
                        <span className="absolute top-0.5 right-0.5 min-w-[20px] h-[20px] bg-yellow-500 rounded-full flex items-center justify-center shadow-lg">
                            <span className="text-[11px] font-bold text-black">
                                {pendingUsersCount > 99 ? "99+" : pendingUsersCount}
                            </span>
                        </span>
                    </Link>
                )}

                <ThemeSwitch />

                <NotificationDropdown />

                <UserMenu />
            </div>
        </header>
    );
}
