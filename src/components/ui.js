"use client";

import { Loader2 } from "lucide-react";

/** Standard panel used by every page section. */
export function Card({
  title,
  subtitle,
  actions,
  children,
  className = "",
  bodyClassName = "",
  titleClassName = "text-sm",
}) {
  return (
    <section className={`glass glass-hover rounded-xl ${className}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-(--border-solid) px-5 py-3.5">
          <div className="min-w-0">
            {title && (
              <h2
                className={`truncate font-semibold tracking-tight text-slate-900 ${titleClassName}`}
              >
                {title}
              </h2>
            )}
            {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={`p-5 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

export function Spinner({ className = "" }) {
  return <Loader2 className={`animate-spin text-orange-500 ${className}`} />;
}

/** Centred placeholder for a panel that is still loading. */
export function LoadingBlock({ label = "Loading…", className = "h-64" }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 text-slate-400 ${className}`}>
      <Spinner className="h-6 w-6" />
      <p className="hud-label">{label}</p>
    </div>
  );
}

/** Empty state. Distinct from an error - "nothing here yet" is not a failure. */
export function EmptyState({ title = "Nothing to show yet", hint, icon: Icon, className = "h-64" }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-2 text-center ${className}`}>
      {Icon && (
        <span className="mb-1 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 ring-1 ring-slate-200">
          <Icon size={22} className="text-slate-400" />
        </span>
      )}
      <p className="text-sm font-medium text-slate-500">{title}</p>
      {hint && <p className="max-w-sm text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

/** Error state that shows the real message rather than a generic apology. */
export function ErrorState({ error, onRetry, className = "h-64" }) {
  return (
    <div className={`flex flex-col items-center justify-center gap-3 text-center ${className}`}>
      <p className="hud-label text-red-600">Could not load this data</p>
      <p className="max-w-md text-xs whitespace-pre-line text-slate-500">
        {error?.message || "Unknown error"}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="rounded-lg bg-solid px-4 py-2 text-xs font-semibold text-on-solid transition hover:opacity-90"
        >
          Try again
        </button>
      )}
    </div>
  );
}

/** Segmented control - used for the chart range pickers. */
export function SegmentedControl({ options, value, onChange, size = "md" }) {
  // Left in sentence case on purpose: the range labels ("Last 30 days") are
  // long enough that tracked-out caps would push this control past the panel
  // header on a laptop.
  const pad = size === "sm" ? "px-2.5 py-1 text-[11px]" : "px-3.5 py-1.5 text-xs";
  return (
    <div className="inline-flex items-center gap-0.5 rounded-lg bg-slate-100 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          aria-pressed={value === option.value}
          className={`rounded-md font-semibold transition ${pad} ${
            value === option.value
              ? "bg-(--surface-solid) text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-700"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Page body wrapper - one place controlling gutters and max width. */
export function PageBody({ children, className = "" }) {
  // Capped and centred on very wide screens so cards and charts do not
  // stretch into thin, unreadable strips.
  return (
    <div className={`@container mx-auto w-full max-w-[2400px] flex-1 space-y-5 p-4 md:p-6 2xl:p-8 ${className}`}>
      {children}
    </div>
  );
}
