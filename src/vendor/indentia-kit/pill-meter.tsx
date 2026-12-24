/**
 * Indentia Kit: pill meter.
 */
import { alpha, mix, soft } from "./chart-kit.js";

export interface PillMeterProps {
  value: number;
  max?: number;
  pills?: number;
  color?: string;
  label?: string;
}

/**
 * Indentia Kit: pill meter.
 */
export function PillMeter({ value, max = 100, pills = 24, color = "var(--fu-accent)", label = "Execution capacity" }: PillMeterProps) {
  const on = max > 0 ? Math.round((value / max) * pills) : 0;
  return (
    <div className="w-full">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-[13px] text-fu-muted">{label}</span>
        <span className="text-sm font-medium tabular-nums text-fu-ink">
          {value}
          <span className="text-fu-faint"> / {max}</span>
        </span>
      </div>
      <div className="flex h-7 gap-[3px]" role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} aria-label={label}>
        {Array.from({ length: pills }, (_, i) => (
          <span
            key={i}
            className="flex-1 rounded-full"
            data-on={i < on || undefined}
            style={
              i < on
                ? { background: "linear-gradient(" + mix(color, 0.13) + "," + color + ")", boxShadow: "inset 0 0 0 1px " + alpha(mix(color, 0.22, "#000000"), 85 / 255) + ", inset 0 1px 0 #ffffff4d" }
                : { background: soft(color, 0.84) }
            }
          />
        ))}
      </div>
    </div>
  );
}
