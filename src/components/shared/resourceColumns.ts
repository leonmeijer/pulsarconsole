import { formatBytes } from "@/lib/format";

export const rate = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, notation: "compact" });

export const topicColumns = [
    { key: "subscriptions", label: "Subscriptions", short: "Subs" },
    { key: "producers", label: "Producers" },
    { key: "storage", label: "Storage", format: formatBytes },
    { key: "messages", label: "Messages in", short: "Msgs in" },
] as const;
export type TopicMetrics = Record<typeof topicColumns[number]["key"], number>;

export const commonColumns = [
    { key: "incoming", label: "In / s", format: rate.format },
    { key: "outgoing", label: "Out / s", format: rate.format },
    { key: "backlog", label: "Backlog" },
] as const;

export interface Column {
    key: keyof TopicMetrics | typeof commonColumns[number]["key"];
    label: string;
    short?: string;
    format?: (value: number) => string;
}

export type UpdateParams = (changes: Record<string, string>) => void;

function bound(params: URLSearchParams, key: string) {
    const raw = params.get(key);
    if (!raw) return;
    const number = Number(raw);
    return Number.isFinite(number) && number >= 0 ? number : undefined;
}

export function columnRanges(columns: Column[], params: URLSearchParams) {
    return columns.map(({ key, label }) => ({
        key, label, min: bound(params, key + "-min"), max: bound(params, key + "-max"),
    }));
}
