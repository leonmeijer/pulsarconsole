import { useState } from "react";
import { Trash2 } from "lucide-react";
import ConfirmDialog from "./ConfirmDialog";

interface Props {
    kind: "tenant" | "namespace" | "topic";
    name: string;
    parent?: string;
    onDelete: (name: string) => Promise<void>;
    loading: boolean;
}

export default function DeleteResource({ kind, name, parent, onDelete, loading }: Props) {
    const [open, setOpen] = useState(false);
    const path = parent ? parent + "/" + name : name;
    return <>
        <button type="button" aria-label={`Delete ${name}`} title={`Delete ${kind}`} onClick={() => setOpen(true)}>
            <Trash2 size={16} />
        </button>
        <ConfirmDialog open={open} onOpenChange={setOpen} variant="danger" loading={loading}
            title={`Delete ${kind}?`} description={`This will permanently delete ${path}. This action cannot be undone.`}
            confirmLabel={`Delete ${kind}`} onConfirm={() => onDelete(name)} />
    </>;
}
