import * as Dialog from "@radix-ui/react-dialog";
import { useQuery } from "@tanstack/react-query";
import { CopyPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import api from "@/api/client";
import { useCreateTopic } from "@/api/hooks";
import type { Topic } from "@/api/types";
import { composeEndpoint, describe, type TopicSchema } from "./payload/topicSchema";

interface Props {
    topic: Topic;
    names: Set<string>;
}

function suggestName(source: string, names: Set<string>) {
    const base = source.replace(/[^a-zA-Z0-9_.-]/g, "-").replace(/^(?=[^a-zA-Z])/, "topic-");
    for (let i = 1; ; i++) {
        const suffix = i === 1 ? "-copy" : `-copy-${i}`;
        const name = base.slice(0, 128 - suffix.length) + suffix;
        if (!names.has(name)) return name;
    }
}

async function copySchema(tenant: string, namespace: string, name: string, definition: string) {
    const endpoint = composeEndpoint(tenant, namespace, name) + "/schema";
    const { data } = await api.get<TopicSchema>(endpoint);
    if (data.console_schema || data.type !== "NONE") throw new Error("The new topic already has a schema.");
    await api.put(endpoint, { revision: data.revision, definition });
}

export default function CloneTopic({ topic, names }: Props) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    return (
        <Dialog.Root open={open} onOpenChange={next => { if (!busy) setOpen(next); }}>
            <Dialog.Trigger asChild>
                <button type="button" title="Clone topic" aria-label={`Clone ${topic.name}`}>
                    <CopyPlus size={16} />
                </button>
            </Dialog.Trigger>
            <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm" />
                <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md max-h-[92dvh] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-popover text-popover-foreground p-6 shadow-xl">
                    <CloneForm topic={topic} names={names} busy={busy} setBusy={setBusy} close={() => setOpen(false)} />
                </Dialog.Content>
            </Dialog.Portal>
        </Dialog.Root>
    );
}

function CloneForm({ topic, names, busy, setBusy, close }: Props & {
    busy: boolean;
    setBusy: (busy: boolean) => void;
    close: () => void;
}) {
    const { tenant, namespace, name: source, persistent } = topic;
    const create = useCreateTopic(tenant, namespace);
    const [name, setName] = useState(() => suggestName(source, names));
    const [includeSchema, setIncludeSchema] = useState(true);
    const [error, setError] = useState("");
    const target = name.trim();
    const invalid = names.has(target) ? "A topic with this name already exists." :
        !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(target) ?
            "Start with a letter and use only letters, numbers, dots, hyphens and underscores." : "";

    const settings = useQuery({
        queryKey: ["clone-topic", tenant, namespace, source, persistent],
        retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
        queryFn: async ({ signal }) => {
            // Pulsar can list individual partitions instead of the logical topic.
            const parent = source.replace(/-partition-\d+$/, "");
            const path = [tenant, namespace, parent].map(encodeURIComponent);
            const { data } = await api.get<{ partitions: number }>(
                `/api/v1/tenants/${path[0]}/namespaces/${path[1]}/topics/${path[2]}/partitions`,
                { params: { persistent }, signal },
            );
            const schema = persistent ? await api.get<TopicSchema>(
                composeEndpoint(tenant, namespace, data.partitions ? parent : source) + "/schema", { signal },
            ) : null;
            return { partitions: data.partitions, schema: schema?.data };
        },
    });
    const schema = settings.data?.schema;
    const definition = schema?.console_schema && schema.definition;
    async function clone() {
        if (busy || invalid || !settings.data) return;
        setBusy(true);
        setError("");
        try {
            await create.mutateAsync({ name: target, persistent, partitions: settings.data.partitions });
        } catch (reason) {
            setError(describe(reason));
            setBusy(false);
            return;
        }
        try {
            if (includeSchema && definition) await copySchema(tenant, namespace, target, definition);
            toast.success(`Topic '${target}' created`);
        } catch (reason) {
            toast.warning(`Topic '${target}' created. Check its JSON Schema before sending messages.`, {
                description: describe(reason),
            });
        }
        setBusy(false);
        close();
    }

    return (
        <form className="space-y-4 text-sm" onSubmit={event => { event.preventDefault(); void clone(); }}>
            <Dialog.Title className="flex items-center gap-2 text-lg font-semibold">
                <CopyPlus size={19} className="text-primary" /> Clone topic
            </Dialog.Title>
            <Dialog.Description className="text-muted-foreground wrap-anywhere">
                Create an empty copy of <strong className="text-foreground">{source}</strong> in {tenant}/{namespace}.
                Messages, subscriptions and broker policies stay on the original.
            </Dialog.Description>
            <label className="block font-medium">New topic name
                <input autoFocus onFocus={event => event.target.select()} value={name} maxLength={128}
                    onChange={event => { setName(event.target.value); setError(""); }}
                    aria-invalid={!!invalid} disabled={busy}
                    className="mt-1.5 w-full rounded-lg border border-border bg-background px-3 py-2 font-mono focus:outline-2 focus:outline-primary" />
            </label>
            {invalid && !busy && <p role="alert" className="text-destructive">{invalid}</p>}
            {settings.isPending && <p role="status">Reading topic settings…</p>}
            {settings.isError && <p role="alert">Could not load topic settings. <button type="button"
                className="text-primary underline" onClick={() => settings.refetch()}>Retry</button></p>}
            {settings.data && <div className="space-y-2 rounded-lg bg-muted p-3">
                <p>{persistent ? "Persistent" : "Non-persistent"} · {settings.data.partitions ?
                    `${settings.data.partitions} partition${settings.data.partitions === 1 ? "" : "s"}` : "Non-partitioned"}</p>
                {definition ? <label className="flex items-center gap-2">
                    <input type="checkbox" checked={includeSchema} disabled={busy}
                        onChange={event => setIncludeSchema(event.target.checked)} />
                    Copy saved JSON Schema
                </label> : schema && schema.type !== "NONE" &&
                    <p className="text-muted-foreground">The broker’s {schema.type} schema will not be copied.</p>}
            </div>}
            {error && <p role="alert" className="text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
                <Dialog.Close disabled={busy} className="rounded-lg border border-border px-4 py-2 hover:bg-muted">Cancel</Dialog.Close>
                <button type="submit" disabled={busy || !!invalid || !settings.data}
                    className="rounded-lg bg-primary px-4 py-2 font-semibold text-primary-foreground disabled:opacity-50">
                    {busy ? "Cloning…" : "Clone topic"}
                </button>
            </div>
        </form>
    );
}
