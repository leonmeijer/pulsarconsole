import { SegmentedControl } from "@/vendor/indentia-kit/segmented-control";
import { isAxiosError } from "axios";
import TopicSchemaDialog from "@/components/TopicSchemaDialog";
import MessageComposer from "@/components/MessageComposer";
import { motion } from "framer-motion";
import {
    RefreshCcw,
    Send,
    Database,
    Eye,
    ExternalLink,
    ChevronDown,
    ChevronRight,
    Copy,
    Clock,
    User,
    FileText,
    Code,
    Layers,
    Settings,
    Star,
    Info,
    Trash2,
    Eraser,
    Pause,
    Play,
    Hash,
    Inbox,
    ArrowDownUp,
    Ruler,
    AlertTriangle,
} from "lucide-react";
import { useState, useRef, useEffect, forwardRef, useImperativeHandle } from "react";
import { Link, useParams, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useTopic, useSubscriptions, useBrowseMessages, useExamineMessages, useDeleteTopic, useTruncateTopic, queryKeys } from "@/api/hooks";
import { useAutoRefresh, formatLastRefresh } from "@/hooks/useAutoRefresh";
import type { Message, MessagePayload } from "@/api/types";
import { cn } from "@/lib/utils";
import MessageResults from "@/components/shared/MessageResults";
import PayloadSize from "@/components/shared/PayloadSize";
import { formatBytes } from "@/lib/format";
import { TopicPartitionEditor, ConfirmDialog, JsonTreeViewer } from "@/components/shared";
import { useFavorites } from "@/context/FavoritesContext";
import { PermissionGate } from "@/components/auth";

function formatRate(rate: number): string {
    if (rate >= 1000000) return `${(rate / 1000000).toFixed(1)}M/s`;
    if (rate >= 1000) return `${(rate / 1000).toFixed(1)}K/s`;
    return `${rate.toFixed(1)}/s`;
}

function formatCount(count: number): string {
    if (count >= 1000000) return `${(count / 1000000).toFixed(1)}M`;
    if (count >= 1000) return `${(count / 1000).toFixed(1)}K`;
    return `${count}`;
}


function formatTimestamp(timestamp: string): string {
    return new Date(timestamp).toLocaleString();
}

const dateTimePartsFormatter = new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
});

// Renders a timestamp with the time portion (hour onwards) emphasized so
// "May 10, 2026, 9:11 PM" reads as date · **time**.
function FormattedTimestamp({ value }: { value: string | number | Date }) {
    const date = value instanceof Date ? value : new Date(value);
    const parts = dateTimePartsFormatter.formatToParts(date);
    const timeStartIdx = parts.findIndex((p) => p.type === 'hour');
    if (timeStartIdx < 0) {
        return <>{formatTimestamp(String(value))}</>;
    }
    const dateStr = parts.slice(0, timeStartIdx).map((p) => p.value).join('');
    const timeStr = parts.slice(timeStartIdx).map((p) => p.value).join('');
    return (
        <>
            {dateStr}
            <span className="font-semibold text-foreground">{timeStr}</span>
        </>
    );
}

// Collapse state persists per topic-detail section via localStorage.
const COLLAPSE_STORAGE_PREFIX = 'pulsar.topic-detail.collapse.';

interface CollapseSetEventDetail {
    key: string;
    open: boolean;
}

function useCollapseState(storageKey: string, defaultOpen = true): [boolean, (next: boolean) => void] {
    const [open, setOpen] = useState<boolean>(() => {
        if (typeof window === 'undefined') return defaultOpen;
        try {
            const raw = window.localStorage.getItem(COLLAPSE_STORAGE_PREFIX + storageKey);
            return raw === null ? defaultOpen : raw === '1';
        } catch {
            return defaultOpen;
        }
    });
    useEffect(() => {
        try {
            window.localStorage.setItem(COLLAPSE_STORAGE_PREFIX + storageKey, open ? '1' : '0');
        } catch {
            // Storage unavailable — collapse just resets next session.
        }
    }, [open, storageKey]);
    // Allow imperative collapse from elsewhere on the page (e.g. the header Browse shortcut).
    useEffect(() => {
        const handler = (event: Event) => {
            const detail = (event as CustomEvent<CollapseSetEventDetail>).detail;
            if (detail?.key === storageKey) setOpen(detail.open);
        };
        window.addEventListener('pulsar:collapse-set', handler);
        return () => window.removeEventListener('pulsar:collapse-set', handler);
    }, [storageKey]);
    return [open, setOpen];
}

function dispatchCollapse(key: string, open: boolean) {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent<CollapseSetEventDetail>('pulsar:collapse-set', { detail: { key, open } }));
}

function CollapsibleSection({
    title,
    storageKey,
    defaultOpen = true,
    rightSlot,
    headingClassName = 'text-xl font-semibold',
    bodyClassName,
    children,
    id,
}: {
    title: React.ReactNode;
    storageKey: string;
    defaultOpen?: boolean;
    rightSlot?: React.ReactNode;
    headingClassName?: string;
    bodyClassName?: string;
    children: React.ReactNode;
    id?: string;
}) {
    const [open, setOpen] = useCollapseState(storageKey, defaultOpen);
    return (
        <div id={id}>
            <div className="flex flex-wrap gap-2 items-center justify-between mb-4">
                <button
                    type="button"
                    onClick={() => setOpen(!open)}
                    className={cn(headingClassName, 'flex items-center gap-2 cursor-pointer select-none hover:text-primary transition-colors')}
                    aria-expanded={open}
                >
                    {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                    {title}
                </button>
                {rightSlot}
            </div>
            {open && <div className={bodyClassName}>{children}</div>}
        </div>
    );
}

function tryExtractJson(text: string): { prefix?: string; json: unknown } | null {
    try {
        return { json: JSON.parse(text) };
    } catch {
        const jsonStart = text.search(/[{[]/);
        if (jsonStart > 0) {
            try {
                return { prefix: text.slice(0, jsonStart).trim(), json: JSON.parse(text.slice(jsonStart)) };
            } catch {
                // not valid JSON
            }
        }
    }
    return null;
}

function PayloadViewer({ payload }: { payload: MessagePayload }) {
    const [expanded, setExpanded] = useState(false);

    const textContent = payload.type === "text" ? String(payload.content) : null;
    const extractedJson = textContent ? tryExtractJson(textContent) : null;

    const label = payload.type === "json"
        ? "JSON"
        : payload.type === "binary"
            ? "BINARY"
            : extractedJson
                ? "TEXT \u2014 JSON payload extracted"
                : "TEXT";

    const renderContent = () => {
        if (payload.type === "json") {
            try {
                return <JsonTreeViewer data={payload.content} defaultExpandDepth={2} />;
            } catch {
                return <span className="text-muted-foreground">Invalid JSON</span>;
            }
        }
        if (payload.type === "binary") {
            return (
                <div className="text-sm">
                    <span className="text-muted-foreground">Binary data</span>
                    {payload.raw && (
                        <pre className="mt-2 font-mono text-xs bg-black/20 p-2 rounded overflow-x-auto">
                            {payload.raw.slice(0, 200)}
                            {payload.raw.length > 200 && "..."}
                        </pre>
                    )}
                </div>
            );
        }
        // Text payload with embedded JSON
        if (extractedJson) {
            return (
                <div>
                    {extractedJson.prefix && (
                        <pre className="text-sm font-mono whitespace-pre-wrap text-muted-foreground mb-2">{extractedJson.prefix}</pre>
                    )}
                    <JsonTreeViewer data={extractedJson.json} defaultExpandDepth={2} />
                </div>
            );
        }
        return <pre className="text-sm font-mono whitespace-pre-wrap">{textContent}</pre>;
    };

    return (
        <div className="bg-white/5 rounded-lg p-3 overflow-x-auto">
            <button type="button" aria-expanded={expanded}
                className="flex items-center gap-2 cursor-pointer"
                onClick={() => setExpanded(!expanded)}
            >
                {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                <span className="text-xs text-muted-foreground uppercase">
                    {label}
                </span>
            </button>
            {expanded && <div className="mt-2">{renderContent()}</div>}
        </div>
    );
}

function MessageCard({ message }: { message: Message }) {
    const [showDetails, setShowDetails] = useState(false);

    const copyToClipboard = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            toast.success("Copied to clipboard");
        } catch {
            toast.error("Clipboard unavailable");
        }
    };

    // Try to get a meaningful identifier from the message
    const getMessageTitle = () => {
        // Check properties first (e.g., doc_id, id, etc.)
        const props = message.properties || {};
        if (props.doc_id) return props.doc_id;
        if (props.id) return props.id;

        // Check payload content for common ID fields
        if (message.payload?.type === 'json' && message.payload.content) {
            const content = message.payload.content as Record<string, unknown>;
            if (typeof content === 'object' && content !== null) {
                if (content.doc_id) return String(content.doc_id);
                if (content.id) return String(content.id);
                if (content.document_id) return String(content.document_id);
                if (content._id) return String(content._id);
            }
        }

        // Check message key
        if (message.key) return message.key;

        // Fallback to index
        return `Message #${message.index + 1}`;
    };

    const title = getMessageTitle();

    // Check if there are any details to show
    const hasDetails = message.key || message.event_time || Object.keys(message.properties || {}).length > 0;

    return (
        <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="glass rounded-xl p-4 space-y-3"
        >
            <div className="flex items-start justify-between">
                <div className="flex min-w-0 items-center gap-3">
                    <div className="p-2 bg-primary/10 rounded-lg">
                        <FileText size={18} className="text-primary" />
                    </div>
                    <div className="min-w-0">
                        <div className="font-medium truncate max-w-md" title={title}>{title}</div>
                        {message.message_id && (
                            <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <span className="font-mono">{message.message_id.length > 20 ? message.message_id.slice(0, 20) + "…" : message.message_id}</span>
                                <button
                                    aria-label="Copy message ID"
                                    onClick={() => copyToClipboard(message.message_id!)}
                                    className="hover:text-primary"
                                >
                                    <Copy size={12} />
                                </button>
                            </div>
                        )}
                    </div>
                </div>
                {hasDetails && (
                    <button
                        aria-label="Message metadata"
                        aria-expanded={showDetails}
                        onClick={() => setShowDetails(!showDetails)}
                        className="text-muted-foreground hover:text-primary"
                    >
                        {showDetails ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
                    </button>
                )}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                {message.publish_time && (
                    <div className="flex items-center gap-1">
                        <Clock size={14} />
                        <FormattedTimestamp value={message.publish_time} />
                    </div>
                )}
                {message.producer_name && (
                    <div className="flex items-center gap-1">
                        <User size={14} />
                        {message.producer_name}
                    </div>
                )}
                <PayloadSize bytes={message.payload.size} />
                {message.redelivery_count > 0 && (
                    <div className="text-orange-400">
                        Redelivered {message.redelivery_count}x
                    </div>
                )}
            </div>

            <PayloadViewer payload={message.payload} />

            {showDetails && (
                <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    className="space-y-2 pt-2 border-t border-white/10"
                >
                    {message.key && (
                        <div className="text-sm">
                            <span className="text-muted-foreground">Key: </span>
                            <span className="font-mono">{message.key}</span>
                        </div>
                    )}
                    {message.event_time && (
                        <div className="text-sm">
                            <span className="text-muted-foreground">Event Time: </span>
                            {formatTimestamp(message.event_time)}
                        </div>
                    )}
                    {Object.keys(message.properties).length > 0 && (
                        <div className="text-sm">
                            <span className="text-muted-foreground">Properties:</span>
                            <div className="mt-1 bg-white/5 rounded p-2">
                                {Object.entries(message.properties).map(([key, value]) => (
                                    <div key={key} className="flex gap-2">
                                        <span className="text-primary font-mono">{key}:</span>
                                        <span>{value}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </motion.div>
            )}
        </motion.div>
    );
}

export interface MessageBrowserHandle {
    /** Switch to "Browse All" + Latest, then run browse. Used by the header Browse shortcut. */
    browseLatest: () => void;
}

const MessageBrowser = forwardRef<MessageBrowserHandle, {
    tenant: string;
    namespace: string;
    topic: string;
    subscriptions: { name: string }[];
}>(function MessageBrowser({ tenant, namespace, topic, subscriptions }, ref) {
    const [browseMode, setBrowseMode] = useState<'subscription' | 'all'>('all');
    const [preferredSub, setPreferredSub] = useState("");
    const selectedSub = subscriptions.find(sub => sub.name === preferredSub)?.name ?? subscriptions[0]?.name ?? "";
    const [initialPosition, setInitialPosition] = useState<'earliest' | 'latest'>('earliest');
    const [messageCount, setMessageCount] = useState(10);
    const [batch, setBatch] = useState<{ source: string; messages: Message[] }>();
    const source = browseMode === "all" ? "all:" + initialPosition : "subscription:" + selectedSub;
    const messages = batch?.source === source ? batch.messages : [];
    const [open, setOpen] = useCollapseState('message-browser', true);

    const browseMessages = useBrowseMessages(tenant, namespace, topic, selectedSub, messageCount);
    const examineMessages = useExamineMessages(tenant, namespace, topic, messageCount);

    const isLoading = browseMessages.isPending || examineMessages.isPending;

    const runBrowse = async (mode: 'subscription' | 'all', position: 'earliest' | 'latest') => {
        if (mode === 'subscription' && !selectedSub) {
            toast.error("Select a subscription first");
            return;
        }
        setBatch(undefined);
        try {
            if (mode === 'all') {
                const result = await examineMessages.mutateAsync({ initial_position: position });
                setBatch({ source: "all:" + position, messages: result.messages });
                if (result.messages.length === 0) {
                    toast.info("No messages in this topic");
                }
            } else {
                const result = await browseMessages.mutateAsync({});
                setBatch({ source: "subscription:" + selectedSub, messages: result.messages });
                if (result.messages.length === 0) {
                    toast.info("No messages in this subscription");
                }
            }
        } catch {
            toast.error("Failed to browse messages");
        }
    };

    const handleBrowse = () => runBrowse(browseMode, initialPosition);

    useImperativeHandle(ref, () => ({
        browseLatest: () => {
            setOpen(true);
            setBrowseMode('all');
            setInitialPosition('latest');
            void runBrowse('all', 'latest');
        },
    // runBrowse closes over selectedSub, but 'all' mode doesn't read it; safe to omit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [tenant, namespace, topic, messageCount]);

    return (
        <div id="message-browser" className="space-y-4 scroll-mt-24">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
                <button
                    type="button"
                    onClick={() => setOpen(!open)}
                    className="text-xl font-semibold flex items-center gap-2 cursor-pointer select-none hover:text-primary transition-colors"
                    aria-expanded={open}
                >
                    {open ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                    <Eye size={20} />
                    Message Browser
                </button>
            </div>

            {open && (
            <>
            <div className="glass p-4 rounded-xl">
                <div className="pc-browse-mode">
                    <span>Browse mode</span>
                    <SegmentedControl ariaLabel="Browse mode" options={["All messages", "By subscription"]}
                        value={browseMode === "all" ? "All messages" : "By subscription"}
                        onChange={next => setBrowseMode(next === "All messages" ? "all" : "subscription")} />
                </div>

                <div className="flex flex-wrap gap-4 items-end">
                    {browseMode === 'subscription' ? (
                        <div className="flex-1 min-w-[200px]">
                            <label className="block text-sm text-muted-foreground mb-2">
                                Subscription
                            </label>
                            <select
                                value={selectedSub}
                                onChange={(e) => setPreferredSub(e.target.value)}
                                className="w-full px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary"
                            >
                                {subscriptions.length === 0 ? (
                                    <option value="" className="bg-popover">No subscriptions available</option>
                                ) : (
                                    subscriptions.map((sub) => (
                                        <option key={sub.name} value={sub.name} className="bg-popover">
                                            {sub.name}
                                        </option>
                                    ))
                                )}
                            </select>
                        </div>
                    ) : (
                        <div className="flex-1 min-w-[200px]">
                            <label className="block text-sm text-muted-foreground mb-2">
                                Start Position
                            </label>
                            <select
                                value={initialPosition}
                                onChange={(e) => setInitialPosition(e.target.value as 'earliest' | 'latest')}
                                className="w-full px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary"
                            >
                                <option value="earliest" className="bg-popover">Earliest (oldest messages)</option>
                                <option value="latest" className="bg-popover">Latest (newest messages)</option>
                            </select>
                        </div>
                    )}
                    <div className="w-32">
                        <label className="block text-sm text-muted-foreground mb-2">
                            Count
                        </label>
                        <select
                            value={messageCount}
                            onChange={(e) => setMessageCount(parseInt(e.target.value))}
                            className="w-full px-4 py-2 bg-white/5 border border-white/10 rounded-lg focus:outline-none focus:border-primary"
                        >
                            <option value={5} className="bg-popover">5</option>
                            <option value={10} className="bg-popover">10</option>
                            <option value={25} className="bg-popover">25</option>
                            <option value={50} className="bg-popover">50</option>
                        </select>
                    </div>
                    <button
                        onClick={handleBrowse}
                        disabled={isLoading || (browseMode === 'subscription' && !selectedSub)}
                        className="px-6 py-2 bg-primary text-white rounded-lg hover:bg-primary/90 disabled:opacity-50 flex items-center gap-2"
                    >
                        <Code size={18} />
                        {isLoading ? "Loading..." : "Browse Messages"}
                    </button>
                </div>

                {browseMode === 'all' && (
                    <p className="text-xs text-muted-foreground mt-3">
                        Browse all messages in the topic regardless of subscription state. This doesn't consume messages.
                    </p>
                )}
            </div>

            {messages.length > 0 && (
                <MessageResults messages={messages}>
                    {message => <MessageCard key={message.index + ":" + message.message_id} message={message} />}
                </MessageResults>
            )}
            </>
            )}
        </div>
    );
});

function SlowTopicNotice() {
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const timer = window.setTimeout(() => setVisible(true), 4000);
        return () => window.clearTimeout(timer);
    }, []);

    if (!visible) return null;

    return (
        <div role="status" className="console-warning">
            <Clock size={18} className="shrink-0" aria-hidden="true" />
            <div>
                <p className="font-semibold">Topic data is taking longer than usual</p>
                <p className="text-sm text-foreground">Pulsar Console is still waiting for a response.</p>
            </div>
        </div>
    );
}

export default function TopicDetailPage() {
    const { tenant, namespace, topic } = useParams<{ tenant: string; namespace: string; topic: string }>();
    const [search, setSearch] = useSearchParams();
    const composing = search.get("compose") === "1";
    const resource = `${tenant}/${namespace}/${topic}`;
    const setComposer = (open: boolean) => {
        const next = new URLSearchParams(search);
        if (open) next.set("compose", "1");
        else next.delete("compose");
        setSearch(next, { replace: !open });
    };
    const navigate = useNavigate();

    const {
        isAutoRefreshEnabled,
        toggleAutoRefresh,
        refresh,
    } = useAutoRefresh({
        enabled: !composing,
        interval: 10000, // 10 seconds
        queryKeys: [
            queryKeys.topic(tenant!, namespace!, topic!),
            queryKeys.subscriptions(tenant!, namespace!, topic!),
        ],
    });

    const isPaused = !isAutoRefreshEnabled;
    const topicQuery = useTopic(tenant!, namespace!, topic!, true, isPaused);
    const subscriptionsQuery = useSubscriptions(tenant!, namespace!, topic!, true, isPaused);
    const { data: topicData, isLoading: topicLoading, refetch: refetchTopic } = topicQuery;
    const { data: subscriptions, isLoading: subsLoading } = subscriptionsQuery;
    const isFetching = topicQuery.isFetching || subscriptionsQuery.isFetching;
    const failedRequests = [
        { query: topicQuery, label: "topic details" },
        { query: subscriptionsQuery, label: "subscriptions" },
    ].filter(({ query }) => query.isError);
    const brokerUnavailable = failedRequests.some(({ query: { error } }) =>
        isAxiosError<{ error?: { code?: string } }>(error) &&
        error.response?.data?.error?.code === "PULSAR_CONNECTION_ERROR",
    );
    const showingStaleData = failedRequests.some(({ query }) => query.data !== undefined);
    const deleteTopic = useDeleteTopic(tenant!, namespace!);
    const truncateTopic = useTruncateTopic(tenant!, namespace!, topic!);

    const [showPartitionEditor, setShowPartitionEditor] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showTruncateConfirm, setShowTruncateConfirm] = useState(false);
    const [showProducers, setShowProducers] = useState(false);
    const { isFavorite, toggleFavorite } = useFavorites();
    const messageBrowserRef = useRef<MessageBrowserHandle>(null);

    const handleBrowseLatest = () => {
        // Collapse other sections first so Message Browser ends up at the top
        // of the viewport after scrolling.
        dispatchCollapse('statistics', false);
        dispatchCollapse('subscriptions', false);
        setShowProducers(false);
        messageBrowserRef.current?.browseLatest();
        // Wait two animation frames so React commits the collapse state and
        // the resulting layout shrinks before we measure the scroll target.
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                document.getElementById('message-browser')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
        });
    };

    const handleDelete = async () => {
        try {
            await deleteTopic.mutateAsync({ topic: topic! });
            toast.success(`Topic '${topic}' deleted`);
            navigate(`/tenants/${tenant}/namespaces/${namespace}/topics`);
        } catch {
            toast.error("Failed to delete topic. It may have active subscriptions.");
        }
    };

    const handleTruncate = async () => {
        try {
            await truncateTopic.mutateAsync({});
            toast.success(`Topic '${topic}' cleared`);
            refetchTopic();
        } catch {
            toast.error("Failed to clear topic messages.");
        }
    };

    if (composing && tenant && namespace && topic) {
        return (
            <PermissionGate action="produce" resourceLevel="topic" resourcePath={resource} showDenied>
                <MessageComposer
                    key={resource}
                    tenant={tenant}
                    namespace={namespace}
                    topic={topic}
                    onClose={() => setComposer(false)}
                />
            </PermissionGate>
        );
    }

    return (
        <div className="space-y-8">
            <div className="flex items-center justify-between">
                <div>
                    <h1 className="text-3xl font-bold">{topic}</h1>
                    <p className="text-muted-foreground mt-1">Topic details, subscriptions, and message browser.</p>
                </div>
                <div className="flex items-center gap-3">
                    {/* Auto-refresh indicator */}
                    {topicQuery.dataUpdatedAt > 0 && <div className="flex max-sm:w-full items-center gap-2 text-sm text-muted-foreground">
                        <Clock size={14} />
                        <span>Topic updated {formatLastRefresh(new Date(topicQuery.dataUpdatedAt))}</span>
                    </div>}
                    <button
                        onClick={toggleAutoRefresh}
                        className={cn(
                            "p-2 rounded-lg transition-colors",
                            isAutoRefreshEnabled
                                ? "bg-primary/20 text-primary"
                                : "bg-white/5 text-muted-foreground hover:bg-white/10"
                        )}
                        title={isAutoRefreshEnabled ? "Pause auto-refresh" : "Enable auto-refresh"}
                    >
                        {isAutoRefreshEnabled ? <Pause size={18} /> : <Play size={18} />}
                    </button>
                    <button
                        type="button"
                        aria-label="Refresh topic"
                        onClick={refresh}
                        className="p-3 glass rounded-xl hover:bg-white/10 transition-all active:scale-95"
                        disabled={isFetching}
                    >
                        <RefreshCcw size={20} className={isFetching ? "animate-spin" : ""} />
                    </button>
                    <PermissionGate action="write" resourceLevel="topic" resourcePath={`${tenant}/${namespace}/${topic}`}>
                        <button
                            onClick={() => setShowTruncateConfirm(true)}
                            className="flex items-center gap-2 px-4 py-3 bg-orange-500/20 text-orange-400 rounded-xl hover:bg-orange-500/30 transition-all active:scale-95"
                        >
                            <Eraser size={18} />
                            Clear
                        </button>
                    </PermissionGate>
                    <PermissionGate action="write" resourceLevel="topic" resourcePath={`${tenant}/${namespace}/${topic}`}>
                        <button
                            onClick={() => setShowDeleteConfirm(true)}
                            className="flex items-center gap-2 px-4 py-3 bg-red-500/20 text-red-400 rounded-xl hover:bg-red-500/30 transition-all active:scale-95"
                        >
                            <Trash2 size={18} />
                            Delete
                        </button>
                    </PermissionGate>
                    {tenant && namespace && topic && topicData && (
                        <PermissionGate action="write" resourceLevel="topic" resourcePath={resource}>
                            <TopicSchemaDialog key={resource} tenant={tenant} namespace={namespace} topic={topic} />
                        </PermissionGate>
                    )}
                    <PermissionGate action="produce" resourceLevel="topic" resourcePath={resource}>
                        <button
                            type="button"
                            onClick={() => setComposer(true)}
                            disabled={!topicData || topicLoading}
                            className="flex items-center gap-2 bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                        >
                            <Send size={18} />
                            Send message
                        </button>
                    </PermissionGate>
                    <button
                        type="button"
                        onClick={handleBrowseLatest}
                        disabled={!topicData || topicLoading}
                        title="Browse latest messages"
                        className="flex items-center gap-2 border border-border hover:bg-muted"
                    >
                        <Eye size={18} />
                        Browse
                    </button>
                </div>
            </div>

            {failedRequests.length > 0 ? (
                <div className="console-warning flex-wrap">
                    <AlertTriangle size={18} className="shrink-0" aria-hidden="true" />
                    <div role="alert" className="min-w-0 flex-1">
                        <p className="font-semibold">{brokerUnavailable ? "Pulsar broker unavailable" : "Could not load topic data"}</p>
                        <p className="text-sm text-foreground">
                            Could not load {failedRequests.map(({ label }) => label).join(" and ")}.
                            {showingStaleData && " Showing previously loaded data where available."}
                        </p>
                    </div>
                    <button type="button" onClick={refresh} disabled={isFetching} className="disabled:opacity-50">
                        {isFetching ? "Retrying…" : "Try again"}
                    </button>
                </div>
            ) : isFetching && <SlowTopicNotice key={resource} />}

            {topicLoading ? (
                <div className="glass h-48 rounded-2xl animate-pulse" />
            ) : topicData && (
                <>
                    {/* Statistics — combines throughput, summary cards & internal stats. */}
                    <CollapsibleSection title="Statistics" storageKey="statistics" bodyClassName="space-y-6">
                    <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
                        {!!topicData.created_at_ms && <span>Created {new Date(topicData.created_at_ms).toLocaleString()}</span>}
                        {!!topicData.last_publish_ms && <span>Last published {new Date(topicData.last_publish_ms).toLocaleString()}</span>}
                        {topicData.subscription_expiration_minutes != null &&
                            <span>Inactive subscription expiry: {topicData.subscription_expiration_minutes === 0
                                ? "Disabled" : `${topicData.subscription_expiration_minutes.toLocaleString()} min`}</span>}
                        {Object.entries(topicData.properties ?? {}).map(([key, value]) =>
                            <code key={key} className="break-all">{key}={value}</code>)}
                    </div>
                    <motion.div
                        initial={{ opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="glass p-5 rounded-xl"
                    >
                        <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                                <ArrowDownUp size={18} className="text-muted-foreground" />
                                <span className="text-sm font-medium">Message Throughput</span>
                            </div>
                            <div className="text-xs text-muted-foreground">
                                Avg size: {topicData.stats.average_msg_size >= 1024
                                    ? formatBytes(topicData.stats.average_msg_size)
                                    : `${topicData.stats.average_msg_size.toFixed(0)} B`}
                            </div>
                        </div>
                        <div className="grid grid-cols-2 gap-4 mb-3">
                            <div>
                                <div className="flex items-center justify-between text-sm mb-1">
                                    <span className="text-green-400 font-medium">Inbound</span>
                                    <span className="text-muted-foreground">{formatBytes(topicData.stats.msg_throughput_in)}/s</span>
                                </div>
                                <div className="text-2xl font-bold text-green-400">{formatRate(topicData.stats.msg_rate_in)}</div>
                            </div>
                            <div className="text-right">
                                <div className="flex items-center justify-between text-sm mb-1">
                                    <span className="text-muted-foreground">{formatBytes(topicData.stats.msg_throughput_out)}/s</span>
                                    <span className="text-blue-400 font-medium">Outbound</span>
                                </div>
                                <div className="text-2xl font-bold text-blue-400">{formatRate(topicData.stats.msg_rate_out)}</div>
                            </div>
                        </div>
                        <div className="flex h-2 rounded-full overflow-hidden bg-white/5 gap-px">
                            <div
                                className="bg-green-500/60 rounded-l-full transition-all duration-500"
                                style={{ flex: topicData.stats.msg_rate_in || 1 }}
                            />
                            <div
                                className="bg-blue-500/60 rounded-r-full transition-all duration-500"
                                style={{ flex: topicData.stats.msg_rate_out || 1 }}
                            />
                        </div>
                    </motion.div>

                    {/* Stats Grid */}
                    <div className="pc-topic-metrics grid grid-cols-2 md:grid-cols-4 gap-4">
                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-teal-500/10 rounded-lg">
                                    <Hash size={20} className="text-teal-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Total Msgs In</div>
                                    <div className="text-xl font-bold">{formatCount(topicData.stats.msg_in_counter)}</div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.05 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-blue-500/10 rounded-lg">
                                    <Hash size={20} className="text-blue-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Total Msgs Out</div>
                                    <div className="text-xl font-bold">{formatCount(topicData.stats.msg_out_counter)}</div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.1 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-purple-500/10 rounded-lg">
                                    <Database size={20} className="text-purple-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Storage</div>
                                    <div className="text-xl font-bold">{formatBytes(topicData.stats.storage_size)}</div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.15 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-orange-500/10 rounded-lg">
                                    <Send size={20} className="text-orange-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Backlog (bytes)</div>
                                    <div className="text-xl font-bold">{formatBytes(topicData.stats.backlog_size)}</div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.2 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-red-500/10 rounded-lg">
                                    <Inbox size={20} className="text-red-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Unacked Msgs</div>
                                    <div className={cn("text-xl font-bold", topicData.stats.msg_backlog > 0 && "text-orange-400")}>
                                        {formatCount(topicData.stats.msg_backlog)}
                                    </div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.25 }}
                            className="glass p-4 rounded-xl"
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-indigo-500/10 rounded-lg">
                                    <Ruler size={20} className="text-indigo-500" />
                                </div>
                                <div>
                                    <div className="text-sm text-muted-foreground">Avg Msg Size</div>
                                    <div className="text-xl font-bold">
                                        {topicData.stats.average_msg_size >= 1024
                                            ? formatBytes(topicData.stats.average_msg_size)
                                            : `${topicData.stats.average_msg_size.toFixed(0)} B`}
                                    </div>
                                </div>
                            </div>
                        </motion.div>

                        <motion.div
                            initial={{ opacity: 0, y: 20 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ delay: 0.3 }}
                            className="glass p-4 rounded-xl cursor-pointer hover:border-primary/50 transition-colors"
                            onClick={() => setShowPartitionEditor(true)}
                        >
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-cyan-500/10 rounded-lg">
                                    <Layers size={20} className="text-cyan-500" />
                                </div>
                                <div className="flex-1">
                                    <div className="text-sm text-muted-foreground">Partitions</div>
                                    <div className="text-xl font-bold">
                                        {topicData.partitions > 0 ? topicData.partitions : "None"}
                                    </div>
                                </div>
                                <Settings size={16} className="text-muted-foreground" />
                            </div>
                        </motion.div>
                    </div>

                    {/* Internal Stats */}
                    <div className="glass p-6 rounded-xl">
                        <h2 className="text-lg font-semibold mb-4">Internal Statistics</h2>
                        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-sm">
                            <div className="pc-stat" tabIndex={0}>
                                <div className="text-muted-foreground flex items-center gap-1 cursor-help">
                                    Entries Added
                                    <Info size={12} className="opacity-50" />
                                </div>
                                <div className="font-medium">{topicData.internal_stats.entries_added_counter.toLocaleString()}</div>
                                <div className="pc-stat-help">
                                    Messages published since the broker loaded this topic. Resets to 0 when the broker restarts or the topic is unloaded. May be lower than Total Entries if messages existed before the last broker restart.
                                </div>
                            </div>
                            <div className="pc-stat" tabIndex={0}>
                                <div className="text-muted-foreground flex items-center gap-1 cursor-help">
                                    Total Entries
                                    <Info size={12} className="opacity-50" />
                                </div>
                                <div className="font-medium">{topicData.internal_stats.number_of_entries.toLocaleString()}</div>
                                <div className="pc-stat-help">
                                    Current number of entries stored in the topic across all ledgers. This decreases when messages are acknowledged and cleaned up by retention policies.
                                </div>
                            </div>
                            <div className="pc-stat" tabIndex={0}>
                                <div className="text-muted-foreground flex items-center gap-1 cursor-help">
                                    Total Size
                                    <Info size={12} className="opacity-50" />
                                </div>
                                <div className="font-medium">{formatBytes(topicData.internal_stats.total_size)}</div>
                                <div className="pc-stat-help">
                                    Total storage size of all entries in the topic across all ledgers in BookKeeper. Includes message payloads, headers, and metadata.
                                </div>
                            </div>
                            <div className="pc-stat" tabIndex={0}>
                                <div className="text-muted-foreground flex items-center gap-1 cursor-help">
                                    Ledger Entries
                                    <Info size={12} className="opacity-50" />
                                </div>
                                <div className="font-medium">{topicData.internal_stats.current_ledger_entries.toLocaleString()}</div>
                                <div className="pc-stat-help">
                                    Number of entries in the current active ledger. Pulsar uses Apache BookKeeper ledgers to store messages. When a ledger reaches its size limit, a new one is created.
                                </div>
                            </div>
                            <div className="pc-stat" tabIndex={0}>
                                <div className="text-muted-foreground flex items-center gap-1 cursor-help">
                                    Ledger Size
                                    <Info size={12} className="opacity-50" />
                                </div>
                                <div className="font-medium">{formatBytes(topicData.internal_stats.current_ledger_size)}</div>
                                <div className="pc-stat-help">
                                    Size of the current active ledger in bytes. When this reaches the configured maximum ledger size, Pulsar rolls over to a new ledger automatically.
                                </div>
                            </div>
                        </div>
                    </div>
                    </CollapsibleSection>

                    {/* Producers */}
                    <div>
                        <h2
                            className="text-xl font-semibold mb-4 flex items-center gap-2 cursor-pointer select-none"
                            onClick={() => setShowProducers(!showProducers)}
                        >
                            {showProducers ? <ChevronDown size={20} /> : <ChevronRight size={20} />}
                            Producers ({topicData.producer_count})
                        </h2>
                        {showProducers && (
                            topicData.producers.length === 0 ? (
                                <div className="glass p-6 rounded-xl text-muted-foreground text-center">
                                    No active producers
                                </div>
                            ) : (
                                <div className="glass rounded-xl overflow-hidden">
                                    <table className="w-full">
                                        <thead className="bg-white/5">
                                            <tr>
                                                <th className="text-left p-4 text-sm font-semibold">Name</th>
                                                <th className="text-left p-4 text-sm font-semibold">Address</th>
                                                <th className="text-right p-4 text-sm font-semibold">Msg Rate</th>
                                                <th className="text-right p-4 text-sm font-semibold">Throughput</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {topicData.producers.map((producer, i) => (
                                                <tr key={i} className="border-t border-white/5 hover:bg-white/5">
                                                    <td className="p-4">{producer.producer_name || 'Unknown'}</td>
                                                    <td className="p-4 text-muted-foreground">{producer.address || '-'}</td>
                                                    <td className="p-4 text-right">{formatRate(producer.msg_rate_in)}</td>
                                                    <td className="p-4 text-right">{formatBytes(producer.msg_throughput_in)}/s</td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )
                        )}
                    </div>

                    {/* Subscriptions */}
                    <CollapsibleSection
                        title={subscriptions ? `Subscriptions (${subscriptions.length})` : "Subscriptions"}
                        storageKey="subscriptions"
                        rightSlot={
                            <Link
                                to={`/tenants/${tenant}/namespaces/${namespace}/topics/${topic}/subscriptions`}
                                className="flex items-center gap-2 text-primary hover:underline text-sm"
                            >
                                Manage Subscriptions
                                <ExternalLink size={14} />
                            </Link>
                        }
                    >
                        {subsLoading ? (
                            <div className="glass h-32 rounded-xl animate-pulse" />
                        ) : subscriptionsQuery.isError && !subscriptions ? (
                            <div className="glass p-6 rounded-xl text-muted-foreground text-center">
                                Subscriptions unavailable
                            </div>
                        ) : !subscriptions?.length ? (
                            <div className="glass p-6 rounded-xl text-muted-foreground text-center">
                                No subscriptions
                            </div>
                        ) : (
                            <div className="glass rounded-xl overflow-x-auto">
                                <table className="w-full">
                                    <thead className="bg-white/5">
                                        <tr>
                                            <th className="w-10 p-4"></th>
                                            <th className="text-left p-4 text-sm font-semibold">Name</th>
                                            <th className="text-left p-4 text-sm font-semibold">Type</th>
                                            <th className="text-right p-4 text-sm font-semibold">Consumers</th>
                                            <th className="text-right p-4 text-sm font-semibold">Backlog (msgs)</th>
                                            <th className="text-right p-4 text-sm font-semibold">Backlog (bytes)</th>
                                            <th className="text-right p-4 text-sm font-semibold">Unacked</th>
                                            <th className="text-right p-4 text-sm font-semibold">Msg Rate</th>
                                            <th className="text-right p-4 text-sm font-semibold">Throughput</th>
                                            <th className="text-right p-4 text-sm font-semibold">Redeliver</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {subscriptions.map((sub) => (
                                            <tr key={sub.name} className={cn(
                                                "border-t border-white/5 hover:bg-white/5 group",
                                                sub.is_blocked && "bg-red-500/5"
                                            )}>
                                                <td className="p-4">
                                                    <div className="flex items-center gap-1">
                                                        {sub.is_blocked && (
                                                            <span title="Blocked on unacked messages">
                                                                <AlertTriangle size={14} className="text-red-400" />
                                                            </span>
                                                        )}
                                                        <button
                                                            onClick={() => toggleFavorite({
                                                                type: 'subscription',
                                                                name: sub.name,
                                                                path: `/tenants/${tenant}/namespaces/${namespace}/topics/${topic}/subscription/${sub.name}`,
                                                                tenant: tenant,
                                                                namespace: namespace,
                                                                topic: topic,
                                                            })}
                                                            className="opacity-0 group-hover:opacity-100 transition-opacity p-1 hover:bg-white/10 rounded"
                                                            title={isFavorite('subscription', sub.name, tenant, namespace, topic) ? "Remove from favorites" : "Add to favorites"}
                                                        >
                                                            <Star
                                                                size={16}
                                                                className={isFavorite('subscription', sub.name, tenant, namespace, topic) ? "text-yellow-500" : "text-muted-foreground hover:text-yellow-500"}
                                                                fill={isFavorite('subscription', sub.name, tenant, namespace, topic) ? "currentColor" : "none"}
                                                            />
                                                        </button>
                                                    </div>
                                                </td>
                                                <td className="p-4 font-medium">
                                                    <Link
                                                        to={`/tenants/${tenant}/namespaces/${namespace}/topics/${topic}/subscription/${sub.name}`}
                                                        className="hover:text-primary hover:underline transition-colors"
                                                    >
                                                        {sub.name}
                                                    </Link>
                                                </td>
                                                <td className="p-4">
                                                    <span className={cn(
                                                        "px-2 py-1 rounded text-xs",
                                                        sub.type === 'Exclusive' ? 'bg-blue-500/20 text-blue-400' :
                                                        sub.type === 'Shared' ? 'bg-green-500/20 text-green-400' :
                                                        sub.type === 'Failover' ? 'bg-yellow-500/20 text-yellow-400' :
                                                        'bg-gray-500/20 text-gray-400'
                                                    )}>
                                                        {sub.type}
                                                    </span>
                                                </td>
                                                <td className="p-4 text-right">{sub.consumer_count}</td>
                                                <td className="p-4 text-right">
                                                    <span className={sub.msg_backlog > 1000 ? 'text-orange-400' : ''}>
                                                        {sub.msg_backlog.toLocaleString()}
                                                    </span>
                                                </td>
                                                <td className="p-4 text-right text-muted-foreground">{formatBytes(sub.backlog_size)}</td>
                                                <td className="p-4 text-right">
                                                    <span className={sub.unacked_messages > 0 ? 'text-orange-400' : ''}>
                                                        {sub.unacked_messages.toLocaleString()}
                                                    </span>
                                                </td>
                                                <td className="p-4 text-right">{formatRate(sub.msg_rate_out)}</td>
                                                <td className="p-4 text-right text-muted-foreground">{formatBytes(sub.msg_throughput_out)}/s</td>
                                                <td className="p-4 text-right">
                                                    <span className={sub.msg_rate_redeliver > 0 ? 'text-red-400' : 'text-muted-foreground'}>
                                                        {formatRate(sub.msg_rate_redeliver)}
                                                    </span>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </CollapsibleSection>

                    {/* Message Browser — rendered unconditionally so the header
                        Browse shortcut works even on topics without subscriptions. */}
                    <MessageBrowser
                        key={JSON.stringify([tenant, namespace, topic])}
                        ref={messageBrowserRef}
                        tenant={tenant!}
                        namespace={namespace!}
                        topic={topic!}
                        subscriptions={subscriptions ?? []}
                    />

                    {/* Partition Editor Modal */}
                    <TopicPartitionEditor
                        open={showPartitionEditor}
                        onOpenChange={setShowPartitionEditor}
                        tenant={tenant!}
                        namespace={namespace!}
                        topic={topic!}
                        currentPartitions={topicData.partitions || 0}
                        onSuccess={() => refetchTopic()}
                    />

                    {/* Clear Topic Confirmation Dialog */}
                    <ConfirmDialog
                        open={showTruncateConfirm}
                        onOpenChange={setShowTruncateConfirm}
                        title="Clear Topic"
                        description={`Are you sure you want to clear all messages from topic "${topic}"? This action cannot be undone and all messages will be permanently deleted.`}
                        confirmLabel="Clear"
                        variant="danger"
                        onConfirm={handleTruncate}
                    />

                    {/* Delete Confirmation Dialog */}
                    <ConfirmDialog
                        open={showDeleteConfirm}
                        onOpenChange={setShowDeleteConfirm}
                        title="Delete Topic"
                        description={`Are you sure you want to delete topic "${topic}"? This action cannot be undone and all data in the topic will be permanently lost.`}
                        confirmLabel="Delete"
                        variant="danger"
                        onConfirm={handleDelete}
                    />
                </>
            )}
        </div>
    );
}
