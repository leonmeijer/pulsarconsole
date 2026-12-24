import * as Dialog from "@radix-ui/react-dialog";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { deleteTopicRequest, queryKeys } from "@/api/hooks";
import { useAuth } from "@/context/AuthContext";

export interface Selection {
    canWrite: (name: string) => boolean;
    selected: Set<string>;
    checkbox: (name?: string) => ReactNode;
}

interface Props {
    tenant: string;
    namespace: string;
    visible: string[];
    table: boolean;
    matches: Set<string>;
    children: (selection: Selection) => ReactNode;
}

export default function TopicSelection({ tenant, namespace, visible, matches, table, children }: Props) {
    const { authRequired, isAuthenticated, user, checkPermission } = useAuth();
    const client = useQueryClient();
    const [chosen, setChosen] = useState(new Set<string>());
    const [confirmation, setConfirmation] = useState<string[]>([]);
    const [busy, setBusy] = useState(false);
    const [failures, setFailures] = useState<string[]>([]);
    const scope = tenant + "/" + namespace;
    const checks = useQueries({
        queries: authRequired && isAuthenticated ? visible.map(name => ({
            queryKey: ["topic-write", user?.id, scope, name],
            queryFn: () => checkPermission("write", "topic", scope + "/" + name),
            retry: false,
        })) : [],
    });
    const permitted = new Set(visible.filter((_, i) => !authRequired || checks[i]?.data === true));
    const selected = new Set([...chosen].filter(name => matches.has(name)));
    const count = visible.filter(name => permitted.has(name) && selected.has(name)).length;
    const all = count > 0 && count === permitted.size;
    const checkbox = (name?: string) => {
        if (!permitted.size || (name && !permitted.has(name))) return null;
        return <input type="checkbox" className="pc-select-topic"
            aria-label={name ? "Select " + name : "Select all topics on this page"}
            ref={input => { if (input) input.indeterminate = !name && count > 0 && !all; }}
            disabled={busy || (!name && checks.some(check => check.isPending))}
            checked={name ? selected.has(name) : all}
            onChange={event => {
                const next = new Set(selected);
                for (const item of name ? [name] : permitted) {
                    if (event.target.checked) next.add(item);
                    else next.delete(item);
                }
                setChosen(next);
                setFailures([]);
            }} />;
    };

    async function remove() {
        if (busy || !confirmation.length) return;
        setBusy(true);
        const failed: string[] = [];
        for (const name of confirmation) {
            try {
                if (authRequired && (!isAuthenticated || !await checkPermission("write", "topic", scope + "/" + name))) {
                    failed.push(name);
                    continue;
                }
                await deleteTopicRequest(tenant, namespace, { topic: name });
            } catch {
                failed.push(name);
            }
        }
        setChosen(new Set(failed));
        setFailures(failed);
        setConfirmation([]);
        setBusy(false);
        void client.invalidateQueries({ queryKey: queryKeys.topics(tenant, namespace) });
        const deleted = confirmation.length - failed.length;
        if (deleted) toast.success(`Deleted ${deleted} ${deleted === 1 ? "topic" : "topics"}`);
    }

    return <>
        {!!permitted.size && <label className="pc-select-page" data-table={table}>{checkbox()} Select page</label>}
        {children({ selected, canWrite: name => permitted.has(name), checkbox })}
        {!!selected.size && <div className="pc-selection">
            <strong role="status">{selected.size} selected</strong>
            <button type="button" disabled={busy} onClick={() => { setChosen(new Set()); setFailures([]); }}>Clear selection</button>
            <button type="button" className="pc-delete-selection" disabled={busy}
                onClick={() => setConfirmation([...selected])}><Trash2 size={15} /> Delete selected</button>
            {!!failures.length && <div className="console-warning wrap-anywhere" role="alert">
                Could not delete {failures.join(", ")}. Check subscriptions and write access before retrying.
            </div>}
        </div>}
        <Dialog.Root open={confirmation.length > 0} onOpenChange={open => { if (!open && !busy) setConfirmation([]); }}>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm" />
                <Dialog.Content className="pc-delete-dialog" aria-busy={busy}>
                    <Dialog.Title>Delete {confirmation.length} {confirmation.length === 1 ? "topic" : "topics"}?</Dialog.Title>
                    <Dialog.Description>
                        This permanently removes the listed topics and their messages from <strong>{scope}</strong>.
                        Topics with subscriptions are protected. This cannot be undone.
                    </Dialog.Description>
                    <ul>{confirmation.map(name => <li key={name}>{name}</li>)}</ul>
                    <footer>
                        <Dialog.Close disabled={busy}>Cancel</Dialog.Close>
                        <button type="button" disabled={busy} onClick={remove}>
                            {busy ? "Deleting…" : "Delete permanently"}
                        </button>
                    </footer>
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    </>;
}
