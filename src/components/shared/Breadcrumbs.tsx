import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import { Link, matchPath, useLocation, useMatches } from "react-router-dom";
import { account, administration, environment, identity, operations, workspace } from "./navigation";

const destinations = [...workspace, ...operations, environment, ...account, ...identity, ...administration];

export default function Breadcrumbs() {
    const { pathname } = useLocation();
    const { tenant, namespace, topic, subscription } = useMatches().at(-1)!.params;
    const crumbs = [{ label: "Pulsar", path: "/dashboard" }];
    if (tenant) {
        const namespaces = `/tenants/${encodeURIComponent(tenant)}/namespaces`;
        const topics = `${namespaces}/${encodeURIComponent(namespace ?? "")}/topics`;
        const detail = `${topics}/${encodeURIComponent(topic ?? "")}`;
        crumbs.push({ label: "Tenants", path: "/tenants" }, { label: tenant, path: namespaces });
        if (namespace) crumbs.push({ label: namespace, path: topics });
        if (topic) crumbs.push({ label: topic, path: detail });
        if (subscription || matchPath("/tenants/:tenant/namespaces/:namespace/topics/:topic/subscriptions", pathname)) {
            crumbs.push({ label: "Subscriptions", path: detail + "/subscriptions" });
        }
        if (subscription) crumbs.push({ label: subscription, path: pathname });
    } else {
        const item = destinations.find(item => item.path === pathname.replace(/\/$/, ""));
        if (pathname.startsWith("/settings/")) crumbs.push({ label: "Settings", path: environment.path });
        if (item) crumbs.push(item);
    }
    return (
        <nav className="pc-crumbs" aria-label="Breadcrumbs">
            {crumbs.map(({ label, path }, index) => (
                <Fragment key={index}>
                    {index > 0 && <ChevronRight size={13} aria-hidden />}
                    {index === crumbs.length - 1
                        ? <span aria-current="page">{label}</span>
                        : <Link to={path}>{label}</Link>}
                </Fragment>
            ))}
        </nav>
    );
}
