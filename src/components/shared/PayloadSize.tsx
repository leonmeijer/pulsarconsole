import { Database } from "lucide-react";
import { formatBytes } from "@/lib/format";

export default function PayloadSize({ bytes }: { bytes?: number | null }) {
    return (
        <span
            className="inline-flex items-center gap-1 tabular-nums"
            title={bytes != null ? `Payload: ${bytes.toLocaleString()} bytes` : "Payload size unavailable"}
        >
            <Database size={14} aria-hidden />
            <span className="sr-only">Payload size</span>
            {bytes != null ? formatBytes(bytes) : "Size unknown"}
        </span>
    );
}
