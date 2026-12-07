"use client";

import { useEffect, useState } from "react";
import { ChevronRight, Menu, User } from "lucide-react";

import { ThemeToggle } from "@/components/ThemeToggle";
import { getUser } from "@/lib/auth";

/** Page header: breadcrumb, theme toggle, current user. */
export default function Topbar({ section, title, onMenuClick, actions }) {
  const [user, setUser] = useState(null);

  // sessionStorage is not available during SSR, so read it after mount.
  useEffect(() => setUser(getUser()), []);

  const displayName = user?.name?.trim() || user?.email || "";
  const initial = displayName.charAt(0).toUpperCase();

  return (
    <header className="sticky top-0 z-20 border-b border-(--border-solid) bg-(--surface-solid) px-4 py-3 md:px-6">
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-lg p-2 text-slate-600 hover:bg-slate-100 md:hidden"
          aria-label="Open navigation"
        >
          <Menu size={20} />
        </button>

        {/* Without a title the block stays as an empty spacer, keeping the
            clock and user menu pushed to the right. */}
        <div className="min-w-0 flex-1">
          {title && (
            <>
              <p className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                {section && (
                  <>
                    <span>{section}</span>
                    <ChevronRight size={11} className="opacity-60" />
                  </>
                )}
                <span className="text-slate-500">{title}</span>
              </p>
              <h1 className="truncate text-lg font-semibold tracking-tight text-slate-900">
                {title}
              </h1>
            </>
          )}
        </div>

        {actions}

        <ThemeToggle />

        <div className="flex items-center gap-2">
          {/* Burnt ink on full brand orange rather than white on it: white
              lands at 2.8:1 against #f4801f, which will not carry a letterform.
              This keeps the fill at full saturation and clears AA. */}
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand text-on-brand">
            {initial ? (
              <span className="text-sm font-semibold">{initial}</span>
            ) : (
              <User size={17} />
            )}
          </div>
          <div className="hidden min-w-0 leading-tight sm:block">
            <p className="truncate text-sm font-semibold text-slate-900">
              {displayName || "Operator"}
            </p>
            <p className="truncate text-[11px] text-slate-500">{user?.role || "Ornate Solar"}</p>
          </div>
        </div>
      </div>
    </header>
  );
}
