import type { ReactNode } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import type { columnRanges, UpdateParams } from "./resourceColumns";

export function SortHeading({ column, order, update, children }: {
    column: { key: string; label: string; short?: string };
    order: string;
    children?: ReactNode;
    update: UpdateParams;
}) {
    const { key, label, short } = column;
    const ascending = key === "name" ? "name" : key + "-asc";
    const descending = key === "name" ? "name-desc" : key;
    const direction = order === ascending ? "ascending" : order === descending ? "descending" : undefined;
    const Icon = direction === "ascending" ? ArrowUp : direction === "descending" ? ArrowDown : ArrowUpDown;
    const next = order === ascending || (!direction && key !== "name") ? descending : ascending;
    return <th scope="col" aria-sort={direction}>
        <div className="pc-column-heading">
            {children}
            <button type="button" className="pc-sort" aria-label={`Sort by ${label}`}
                title={`Sort by ${label}, ${next === ascending ? "ascending" : "descending"}`}
                onClick={() => update({ sort: next })}>
                {short ?? label}<Icon size={13} aria-hidden />
            </button>
        </div>
    </th>;
}

export function ColumnFilters({ ranges, update }: {
    ranges: ReturnType<typeof columnRanges>;
    update: UpdateParams;
}) {
    return <div className="pc-column-filters" role="group" aria-label="Column filters">
        {ranges.map(({ key, label, min, max }) => {
            const invalid = min !== undefined && max !== undefined && min > max;
            const title = key === "storage" ? "Storage (bytes)" : label;
            return <fieldset key={key}>
                <legend>{title}</legend>
                <div>
                    {(["min", "max"] as const).map(side => <input key={side}
                        type="number" min="0" step={key === "incoming" || key === "outgoing" ? "any" : "1"}
                        placeholder={side === "min" ? "Min" : "Max"} aria-invalid={invalid}
                        aria-label={`${title} ${side === "min" ? "minimum" : "maximum"}`}
                        value={(side === "min" ? min : max) ?? ""}
                        onChange={event => update({ [key + "-" + side]: event.target.value })} />)}
                </div>
                {invalid && <small role="alert">Min exceeds max</small>}
            </fieldset>;
        })}
    </div>;
}
