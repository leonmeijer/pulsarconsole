"use client";
/**
 * Indentia Kit: segmented control.
 */
import { useRef, useState, type KeyboardEvent } from "react";
import { cx } from "./cx.js";

export interface SegmentedControlProps {
  options: string[];
  defaultValue?: string;
  /**
 * Indentia Kit: segmented control.
 */
  value?: string;
  onChange?: (value: string) => void;
  className?: string;
  /** Accessible name of the radio group (Indentia addition). */
  ariaLabel?: string;
}

export function SegmentedControl({ options, defaultValue, value: controlled, onChange, className, ariaLabel }: SegmentedControlProps) {
  const [inner, setInner] = useState(defaultValue ?? options[0]);
  const value = controlled ?? inner;
  const index = Math.max(0, options.indexOf(value ?? ""));
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const select = (o: string) => {
    if (controlled === undefined) setInner(o);
    onChange?.(o);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : step ? (i + step + options.length) % options.length : -1;
    if (next < 0) return;
    e.preventDefault();
    select(options[next]!);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cx("relative inline-grid h-8 rounded-fu-sm bg-fu-hover p-0.5", className)} style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      <span
        aria-hidden="true"
        className="absolute inset-y-0.5 left-0.5 rounded-[calc(var(--fu-radius-sm)-2px)] border border-fu-line bg-fu-surface shadow-fu-card transition-transform duration-200 ease-out"
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map((o, i) => (
        <button
          key={o}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={o === value}
          tabIndex={i === index ? 0 : -1}
          onClick={() => select(o)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={cx("relative z-10 px-3 text-[13px] font-medium transition-colors", o === value ? "text-fu-ink" : "text-fu-muted hover:text-fu-body")}
        >
          {o}
        </button>
      ))}
    </div>
  );
}
