"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, BarChart3, Cpu, LayoutDashboard, LogOut, Settings } from "lucide-react";

import { clearSession } from "@/lib/auth";
import { showSuccess } from "@/lib/toast";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  {
    href: "/devices",
    label: "Devices",
    icon: Cpu,
    children: [{ href: "/analytics", label: "Analytics", icon: BarChart3 }],
  },
  { href: "/faults", label: "Faults", icon: AlertTriangle },
  { href: "/settings", label: "Settings", icon: Settings },
];

export default function Sidebar({ onNavigate }) {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = () => {
    clearSession();
    showSuccess("Signed out");
    router.replace("/login");
  };

  return (
    <aside className="glass-dark flex h-full w-64 shrink-0 flex-col text-slate-300">
      {/* Brand */}
      <div className="relative flex items-center gap-3 px-5 py-5">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.png" alt="Ornate Solar" className="h-9 w-auto shrink-0 object-contain" />
        <div className="min-w-0">
          <p className="text-sm font-semibold leading-tight text-white">Ornate Solar</p>
          <p className="text-[11px] uppercase tracking-wide text-slate-400">Krishna Box</p>
        </div>
        <span className="absolute inset-x-0 bottom-0 h-px bg-white/10" />
      </div>

      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-4">
        <p className="hud-label mb-2 px-3">Workspace</p>
        <ul className="space-y-1">
          {NAV.map((item) => {
            const Icon = item.icon;
            // Exact match for the dashboard root, prefix match elsewhere so a
            // device detail page keeps "Devices" highlighted.
            const active =
              pathname === item.href ||
              (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`));
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`relative flex items-center gap-3 overflow-hidden rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                    active ? "nav-active text-orange-300" : "hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon size={18} />
                  <span>{item.label}</span>
                </Link>
                {item.children && (
                  // Tree lines: a vertical rail from the parent's icon, with a
                  // curved elbow into each child.
                  <ul className="mt-1 space-y-1">
                    {item.children.map((child, index) => {
                      const ChildIcon = child.icon;
                      const childActive =
                        pathname === child.href || pathname.startsWith(`${child.href}/`);
                      const last = index === item.children.length - 1;
                      return (
                        <li key={child.href} className="relative pl-9">
                          <span
                            className={`absolute left-[20px] top-[-4px] w-px bg-white/20 ${
                              last ? "h-[24px]" : "bottom-0"
                            }`}
                          />
                          <span className="absolute left-[20px] top-[4px] h-4 w-3 rounded-bl-lg border-b border-l border-white/20" />
                          <Link
                            href={child.href}
                            onClick={onNavigate}
                            aria-current={childActive ? "page" : undefined}
                            className={`relative flex items-center gap-2.5 overflow-hidden rounded-lg px-3 py-2 text-sm font-medium transition ${
                              childActive
                                ? "nav-active text-orange-300"
                                : "text-slate-400 hover:bg-white/5 hover:text-white"
                            }`}
                          >
                            <ChildIcon size={16} />
                            <span>{child.label}</span>
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="relative border-t border-white/10 px-3 py-4">
        <button
          type="button"
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-red-500/10 hover:text-red-400"
        >
          <LogOut size={18} />
          <span>Sign Out</span>
        </button>
        <p className="readout mt-3 text-center text-[10px] text-slate-500">v1.0 · © Ornate Solar</p>
      </div>
    </aside>
  );
}
