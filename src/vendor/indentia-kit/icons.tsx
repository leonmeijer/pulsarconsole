// Pulsar uses its existing Lucide icon set in the two Kit fields.
import { Folder, Search } from "lucide-react";
export type IconName = "folder" | "search";
export function Icon({ name, ...props }: { name: IconName; size: number; className?: string }) {
    const Glyph = name === "search" ? Search : Folder;
    return <Glyph aria-hidden {...props} />;
}
