import { motion } from "framer-motion";
import { Plus, RefreshCcw, Trash2 } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { useTopics, useCreateTopic, useDeleteTopic, useDeleteNamespace } from "@/api/hooks";
import CloneTopic from "@/components/CloneTopic";
import DeleteResource from "@/components/shared/DeleteResource";
import ResourceExplorer from "@/components/shared/ResourceExplorer";
import { PermissionGate, usePermission } from "@/components/auth";
import { ConfirmDialog } from "@/components/shared";
import { formatBytes } from "@/lib/format";

export default function TopicsPage() {
    const { tenant, namespace } = useParams<{ tenant: string; namespace: string }>();
    const navigate = useNavigate();
    const { data: topics, isLoading, isError, refetch } = useTopics(tenant!, namespace!);
    const { hasPermission, isLoading: checkingWrite } = usePermission("write", "topic", `${tenant}/${namespace}`);
    const canCreate = hasPermission && !checkingWrite;
    const names = new Set(topics?.map(topic => topic.name));
    const createTopic = useCreateTopic(tenant!, namespace!);
    const deleteTopic = useDeleteTopic(tenant!, namespace!);
    const deleteNamespace = useDeleteNamespace(tenant!);
    const [showCreate, setShowCreate] = useState(false);
    const [showDeleteNamespaceConfirm, setShowDeleteNamespaceConfirm] = useState(false);
    const [newTopicName, setNewTopicName] = useState("");
    const [partitions, setPartitions] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (showCreate) {
            // Use a small delay to ensure the animation/render is complete
            const timer = setTimeout(() => {
                inputRef.current?.focus();
            }, 50);
            return () => clearTimeout(timer);
        }
    }, [showCreate]);

    const handleCreate = async () => {
        if (!newTopicName.trim()) {
            toast.error("Topic name is required");
            return;
        }
        try {
            await createTopic.mutateAsync({
                name: newTopicName.trim(),
                persistent: true,
                partitions,
            });
            toast.success(`Topic '${newTopicName}' created`);
            setNewTopicName("");
            setPartitions(0);
            setShowCreate(false);
        } catch {
            toast.error("Failed to create topic");
        }
    };

    const handleDelete = async (name: string) => {
        try {
            await deleteTopic.mutateAsync({ topic: name });
            toast.success(`Topic '${name}' deleted`);
        } catch {
            toast.error("Failed to delete topic. It may have active subscriptions.");
        }
    };

    const handleDeleteNamespace = async () => {
        try {
            await deleteNamespace.mutateAsync(namespace!);
            toast.success(`Namespace '${namespace}' deleted`);
            navigate(`/tenants/${tenant}/namespaces`);
        } catch {
            toast.error("Failed to delete namespace. It may have topics.");
        }
    };


    return (
        <div className="space-y-8">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold">Topics</h1>
                    <p className="text-muted-foreground mt-1">Manage topics in {tenant}/{namespace}.</p>
                </div>
                <div className="flex gap-3">
                    <button
                        onClick={() => refetch()}
                        aria-label="Refresh now"
                        className="p-3 glass rounded-xl hover:bg-white/10 transition-all active:scale-95"
                    >
                        <RefreshCcw size={20} className={isLoading ? "animate-spin" : ""} />
                    </button>
                    <PermissionGate action="write" resourceLevel="namespace" resourcePath={`${tenant}/${namespace}`}>
                        <button
                            onClick={() => setShowDeleteNamespaceConfirm(true)}
                            className="flex items-center gap-2 px-4 py-3 bg-red-500/20 text-red-400 rounded-xl hover:bg-red-500/30 transition-all active:scale-95"
                        >
                            <Trash2 size={18} />
                            Delete
                        </button>
                    </PermissionGate>
                    {canCreate && (
                        <button
                            onClick={() => setShowCreate(true)}
                            className="flex items-center gap-2 px-6 py-3 bg-primary text-white rounded-xl shadow-lg shadow-primary/20 hover:scale-[1.02] transition-all active:scale-95 font-semibold"
                        >
                            <Plus size={20} />
                            Create Topic
                        </button>
                    )}
                </div>
            </div>

            <ConfirmDialog
                open={showDeleteNamespaceConfirm}
                onOpenChange={setShowDeleteNamespaceConfirm}
                title="Delete Namespace"
                description={`Are you sure you want to delete namespace "${namespace}"? This action cannot be undone and all topics within the namespace will be lost.`}
                confirmLabel="Delete"
                variant="danger"
                onConfirm={handleDeleteNamespace}
            />

            {canCreate && showCreate && (
                <motion.div
                    initial={{ opacity: 0, y: -10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="glass p-6 rounded-2xl"
                >
                    <h3 className="text-lg font-semibold mb-4">Create New Topic</h3>
                    <div className="flex gap-6 items-end flex-wrap">
                        <div className="flex-1 min-w-[200px] space-y-1.5">
                            <label className="text-sm font-medium text-muted-foreground ml-1">Topic Name</label>
                            <input
                                ref={inputRef}
                                type="text"
                                value={newTopicName}
                                onChange={(e) => setNewTopicName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCreate();
                                    if (e.key === 'Escape') setShowCreate(false);
                                }}
                                placeholder="e.g. my-awesome-topic"
                                className="w-full px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary transition-colors"
                            />
                        </div>
                        <div className="w-32 space-y-1.5">
                            <label className="text-sm font-medium text-muted-foreground ml-1">Partitions</label>
                            <input
                                type="number"
                                value={partitions}
                                onChange={(e) => setPartitions(parseInt(e.target.value) || 0)}
                                placeholder="0"
                                min="0"
                                className="w-full px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary transition-colors"
                            />
                        </div>
                        <div className="flex gap-2">
                            <button
                                onClick={handleCreate}
                                disabled={createTopic.isPending}
                                className="px-6 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 disabled:opacity-50 font-semibold shadow-lg shadow-primary/10 transition-all active:scale-95"
                            >
                                {createTopic.isPending ? "Creating..." : "Create"}
                            </button>
                            <button
                                onClick={() => setShowCreate(false)}
                                className="px-6 py-2 bg-white/10 rounded-lg hover:bg-white/20 transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                    <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1.5 ml-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-primary/50" />
                        Use <code className="text-primary/80">0</code> for a standard topic. Increase partitions for higher throughput across multiple brokers.
                    </p>
                </motion.div>
            )}

            <ResourceExplorer kind="topic" loading={isLoading} failed={isError} retry={refetch}
                items={(topics ?? []).map(topic => ({
                    destination: { type: "topic", name: topic.name, tenant, namespace, path: `/tenants/${tenant}/namespaces/${namespace}/topics/${topic.name}` },
                    summary: <>
                        <span>{topic.subscription_count} subscriptions</span>
                        <span>{topic.producer_count} producers</span>
                        <span>{formatBytes(topic.storage_size)}</span>
                        <span>{topic.msg_in_counter.toLocaleString()} messages in</span>
                    </>,
                    incoming: topic.msg_rate_in,
                    outgoing: topic.msg_rate_out,
                    backlog: topic.msg_backlog,
                    actions: <>
                        <PermissionGate action="write" resourceLevel="topic" resourcePath={`${tenant}/${namespace}/${topic.name}`}>
                            <DeleteResource kind="topic" name={topic.name} parent={tenant + "/" + namespace}
                                onDelete={handleDelete} loading={deleteTopic.isPending} />
                        </PermissionGate>
                        {canCreate && <CloneTopic topic={topic} names={names} />}
                    </>,
                }))}
            />
        </div>
    );
}
