import { motion } from "framer-motion";
import { Plus, RefreshCcw, Play, Pause } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useTenants, useCreateTenant, useDeleteTenant } from "@/api/hooks";
import DeleteResource from "@/components/shared/DeleteResource";
import ResourceExplorer from "@/components/shared/ResourceExplorer";
import { PermissionGate } from "@/components/auth";

export default function TenantsPage() {
    const [isPaused, setIsPaused] = useState(false);
    const { data: tenants, isLoading, isError, refetch } = useTenants({ paused: isPaused });
    const createTenant = useCreateTenant();
    const deleteTenant = useDeleteTenant();
    const [showCreate, setShowCreate] = useState(false);
    const [newTenantName, setNewTenantName] = useState("");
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
        if (!newTenantName.trim()) {
            toast.error("Tenant name is required");
            return;
        }
        try {
            await createTenant.mutateAsync({ name: newTenantName.trim() });
            toast.success(`Tenant '${newTenantName}' created`);
            setNewTenantName("");
            setShowCreate(false);
        } catch {
            toast.error("Failed to create tenant");
        }
    };

    const handleDelete = async (name: string) => {
        try {
            await deleteTenant.mutateAsync(name);
            toast.success(`Tenant '${name}' deleted`);
        } catch {
            toast.error("Failed to delete tenant. It may have namespaces.");
        }
    };

    return (
        <div className="space-y-8">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold">Tenants</h1>
                    <p className="text-muted-foreground mt-1">Manage all tenants and their cluster permissions.</p>
                </div>
                <div className="flex gap-3">
                    <button
                        onClick={() => setIsPaused(!isPaused)}
                        className={`p-3 glass rounded-xl hover:bg-white/10 transition-all active:scale-95 ${isPaused ? 'text-yellow-500' : 'text-green-500'}`}
                        title={isPaused ? "Resume auto-refresh" : "Pause auto-refresh"}
                    >
                        {isPaused ? <Play size={20} /> : <Pause size={20} />}
                    </button>
                    <button
                        onClick={() => refetch()}
                        aria-label="Refresh now"
                        className="p-3 glass rounded-xl hover:bg-white/10 transition-all active:scale-95"
                        title="Refresh now"
                    >
                        <RefreshCcw size={20} className={isLoading ? "animate-spin" : ""} />
                    </button>
                    <PermissionGate action="write" resourceLevel="tenant">
                        <button
                            onClick={() => setShowCreate(true)}
                            className="flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20 hover:scale-[1.02] transition-all active:scale-95 font-semibold"
                        >
                            <Plus size={20} />
                            Create Tenant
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
                    <h3 className="text-lg font-semibold mb-4">Create New Tenant</h3>
                    <div className="flex gap-4">
                        <input
                            ref={inputRef}
                            type="text"
                            value={newTenantName}
                            onChange={(e) => setNewTenantName(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') handleCreate();
                                if (e.key === 'Escape') setShowCreate(false);
                            }}
                            placeholder="Tenant name"
                            className="flex-1 px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary"
                        />
                        <button
                            onClick={handleCreate}
                            disabled={createTenant.isPending}
                            className="px-6 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 disabled:opacity-50"
                        >
                            {createTenant.isPending ? "Creating..." : "Create"}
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

            <ResourceExplorer kind="tenant" loading={isLoading} failed={isError} retry={refetch}
                items={(tenants ?? []).map(tenant => ({
                    destination: { type: "tenant", name: tenant.name, path: `/tenants/${tenant.name}/namespaces` },
                    summary: <><span>{tenant.namespace_count} Namespaces</span><span>{tenant.topic_count} Topics</span></>,
                    incoming: tenant.msg_rate_in,
                    outgoing: tenant.msg_rate_out,
                    backlog: tenant.total_backlog,
                    actions: <>
                        <PermissionGate action="write" resourceLevel="tenant" resourcePath={tenant.name}>
                            <DeleteResource kind="tenant" name={tenant.name}
                                onDelete={handleDelete} loading={deleteTenant.isPending} />
                        </PermissionGate>
                    </>,
                }))}
            />
        </div>
    );
}
