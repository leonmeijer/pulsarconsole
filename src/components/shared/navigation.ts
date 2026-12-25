import {
    Bell, BookOpen, Building2, Globe, Key, LayoutDashboard, Network, Lock, Monitor,
    ScrollText, Server, Shield, UserCog, Users, type LucideIcon,
} from "lucide-react";
import { screens } from "../../../backend/app/workspace.json";

const icons: Record<string, LucideIcon> = {
    dashboard: LayoutDashboard, graph: Network, catalog: BookOpen, tenants: Building2, brokers: Server, notifications: Bell,
    audit: ScrollText, environment: Globe, tokens: Key, sessions: Monitor, roles: Shield,
    users: Users, oidc: UserCog, auth: Lock, channels: Bell,
};

function section(name: string) {
    return screens.filter(screen => screen.section === name)
        .map(screen => ({ icon: icons[screen.id] ?? Globe, label: screen.label, path: "/" + screen.path }));
}

export const workspace = section("workspace");
export const operations = section("operations");
export const [environment] = section("environment");
export const account = section("account");
export const identity = section("identity");
export const administration = section("administration");
