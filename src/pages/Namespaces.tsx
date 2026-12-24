import { motion } from "framer-motion";
import { Plus, RefreshCcw, Settings, Clock, Shield } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { useParams } from "react-router-dom";
import { toast } from "sonner";
import { useNamespaces, useCreateNamespace, useDeleteNamespace } from "@/api/hooks";
import type { Namespace, NamespacePolicies } from "@/api/types";
import { NamespacePolicyEditor } from "@/components/shared";
import DeleteResource from "@/components/shared/DeleteResource";
import ResourceExplorer from "@/components/shared/ResourceExplorer";
import { PermissionGate } from "@/components/auth";
import { formatBytes } from "@/lib/format";

export default function NamespacesPage() {
    const { tenant } = useParams<{ tenant: string }>();
    const { data: namespaces, isLoading, isError, refetch } = useNamespaces(tenant!);
    const createNamespace = useCreateNamespace(tenant!);
    const deleteNamespace = useDeleteNamespace(tenant!);
    const [showCreate, setShowCreate] = useState(false);
    const [newNamespaceName, setNewNamespaceName] = useState("");
    const [editingNamespace, setEditingNamespace] = useState<Namespace | null>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (showCreate) {
            const timer = setTimeout(() => {
                inputRef.current?.focus();
            }, 50);
            return () => clearTimeout(timer);
        }
    }, [showCreate]);

    const handleCreate = async () => {
        if (!newNamespaceName.trim()) {
            toast.error("Namespace name is required");
            return;
        }
        try {
            await createNamespace.mutateAsync({ namespace: newNamespaceName.trim() });
            toast.success(`Namespace '${newNamespaceName}' created`);
            setNewNamespaceName("");
            setShowCreate(false);
        } catch {
            toast.error("Failed to create namespace");
        }
    };

    const handleDelete = async (name: string) => {
        try {
            await deleteNamespace.mutateAsync(name);
            toast.success(`Namespace '${name}' deleted`);
        } catch {
            toast.error("Failed to delete namespace. It may have topics.");
        }
    };


    const formatMinutes = (minutes?: number) => {
        if (!minutes) return "Unlimited";
        if (minutes >= 1440) return `${(minutes / 1440).toFixed(0)}d`;
        if (minutes >= 60) return `${(minutes / 60).toFixed(0)}h`;
        return `${minutes}m`;
    };

    const hasPolicies = (policies: NamespacePolicies) => {
        return policies.retention_time_minutes ||
            policies.retention_size_mb ||
            policies.message_ttl_seconds ||
            policies.deduplication_enabled;
    };

    return (
        <div className="space-y-8">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold">Namespaces</h1>
                    <p className="text-muted-foreground mt-1">Manage namespaces in tenant {tenant}.</p>
                </div>
                <div className="flex gap-3">
                    <button
                        onClick={() => refetch()}
                        aria-label="Refresh now"
                        className="p-3 glass rounded-xl hover:bg-white/10 transition-all active:scale-95"
                    >
                        <RefreshCcw size={20} className={isLoading ? "animate-spin" : ""} />
                    </button>
                    <PermissionGate action="write" resourceLevel="namespace" resourcePath={tenant}>
                        <button
                            onClick={() => setShowCreate(true)}
                            className="flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20 hover:scale-[1.02] transition-all active:scale-95 font-semibold"
                        >
                            <Plus size={20} />
                            Create Namespace
                        </button>
                    </PermissionGate>
                </div>
            </div>

            {showCreate && (
                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="glass p-6 rounded-2xl"
                >
                    <h3 className="text-lg font-semibold mb-4">Create New Namespace</h3>
                    <div className="flex gap-4">
                        <input
                            ref={inputRef}
                            type="text"
                            value={newNamespaceName}
                            onChange={(e) => setNewNamespaceName(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCreate();
                                if (e.key === 'Escape') setShowCreate(false);
                            }}
                            placeholder="Namespace name"
                            className="flex-1 px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary"
                        />
                        <button
                            onClick={handleCreate}
                            disabled={createNamespace.isPending}
                            className="px-6 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 disabled:opacity-50"
                        >
                            {createNamespace.isPending ? "Creating..." : "Create"}
                        </button>
                        <button
                            onClick={() => setShowCreate(false)}
                            className="px-6 py-2 bg-white/10 rounded-lg hover:bg-white/20"
                        >
                            Cancel
                        </button>
                    </div>
                </motion.div>
            )}

            <ResourceExplorer kind="namespace" loading={isLoading} failed={isError} retry={refetch}
                items={(namespaces ?? []).map(ns => ({
                    destination: { type: "namespace", name: ns.namespace, tenant, path: `/tenants/${tenant}/namespaces/${ns.namespace}/topics` },
                    summary: <><span>{ns.topic_count} Topics</span><span>Storage: {formatBytes(ns.total_storage_size)}</span></>,
                    details: hasPolicies(ns.policies) ? (
                        <div className="policy-list">
                            {!!ns.policies.retention_time_minutes && <span><Clock />Retention {formatMinutes(ns.policies.retention_time_minutes)}</span>}
                            {!!ns.policies.message_ttl_seconds && <span><Clock />TTL {ns.policies.message_ttl_seconds}s</span>}
                            {ns.policies.deduplication_enabled && <span><Shield />Dedup</span>}
                        </div>
                    ) : null,
                    incoming: ns.msg_rate_in,
                    outgoing: ns.msg_rate_out,
                    backlog: ns.total_backlog,
                    actions: <>
                        <PermissionGate action="admin" resourceLevel="namespace" resourcePath={`${tenant}/${ns.namespace}`}>
                            <button
                                onClick={() => setEditingNamespace(ns)}
                                className="p-2 hover:bg-white/10 rounded-lg transition-colors"
                                title="Edit Policies"
                            >
                                <Settings size={18} className="text-muted-foreground hover:text-primary" />
                            </button>
                        </PermissionGate>
                        <PermissionGate action="write" resourceLevel="namespace" resourcePath={`${tenant}/${ns.namespace}`}>
                            <DeleteResource kind="namespace" name={ns.namespace} parent={tenant}
                                onDelete={handleDelete} loading={deleteNamespace.isPending} />
                        </PermissionGate>
                    </>,
                }))}
            />

            {/* Policy Editor Modal */}
            {editingNamespace && (
                <NamespacePolicyEditor
                    open={true}
                    onOpenChange={(open) => !open && setEditingNamespace(null)}
                    tenant={tenant!}
                    namespace={editingNamespace.namespace}
                    currentPolicies={editingNamespace.policies}
                    onSuccess={() => refetch()}
                />
            )}
        </div>
    );
}
