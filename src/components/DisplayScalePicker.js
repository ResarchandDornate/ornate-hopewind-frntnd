"use client";

import { useEffect, useState } from "react";

import { SCALE_OPTIONS, getScalePreference, setScalePreference } from "@/lib/displayScale";

// Segmented control matching ThemePicker. Applies instantly and is remembered
// per browser — set it once on the TV and it sticks.
export default function DisplayScalePicker() {
  const [value, setValue] = useState(null);

  useEffect(() => {
    setValue(getScalePreference());
  }, []);

  return (
    <div role="radiogroup" aria-label="Display size" className="inline-flex rounded-lg bg-slate-100 p-1">
      {SCALE_OPTIONS.map((option) => {
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => {
              setScalePreference(option.value);
              setValue(option.value);
            }}
            className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
              active
                ? "bg-(--surface-solid) text-slate-900 shadow-sm"
                : "text-slate-500 hover:text-slate-700"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
