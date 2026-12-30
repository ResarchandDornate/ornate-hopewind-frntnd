"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  AlertTriangle,
  BarChart3,
  BatteryCharging,
  ChevronsLeft,
  ChevronsRight,
  Cpu,
  HardDriveUpload,
  LayoutDashboard,
  LogOut,
  Settings,
} from "lucide-react";

import { useQuery, useQueryClient } from "@tanstack/react-query";

import { clearSession } from "@/lib/auth";
import { fetchMe } from "@/lib/devicesApi";
import { queryKeys } from "@/lib/queryKeys";
import { showSuccess } from "@/lib/toast";

const NAV = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  {
    href: "/devices",
    label: "Devices",
    icon: Cpu,
    children: [{ href: "/analytics", label: "Analytics", icon: BarChart3 }],
  },
  // Battery PCS units, read-only. Its own entry rather than a Devices child:
  // the device screens are PV-specific (strings, MPPT, yield) and a PCS shares
  // none of that.
  { href: "/pcs", label: "PCS", icon: BatteryCharging },
  { href: "/faults", label: "Faults", icon: AlertTriangle },
  { href: "/firmware", label: "Firmware", icon: HardDriveUpload, staffOnly: true },
  { href: "/settings", label: "Settings", icon: Settings },
];

// collapsed: icon-only rail (desktop). onToggle: arrow button — collapses the
// rail on desktop, closes the drawer on mobile. Omit onToggle to hide it.
export default function Sidebar({ onNavigate, collapsed = false, onToggle, toggleLabel }) {
  const pathname = usePathname();
  const router = useRouter();
  const meQuery = useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, staleTime: 300000 });
  const isStaff = Boolean(meQuery.data?.data?.is_staff);
  const nav = NAV.filter((item) => !item.staffOnly || isStaff);

  const queryClient = useQueryClient();

  const handleLogout = () => {
    clearSession();
    // The health result is per user (their loggers): drop it so the next
    // login in this tab does not briefly show it on Settings / in pop-ups.
    queryClient.removeQueries({ queryKey: queryKeys.health });
    showSuccess("Signed out");
    router.replace("/login");
  };

  return (
    <aside
      className={`glass-dark flex h-full shrink-0 flex-col text-slate-300 transition-[width] duration-200 ${
        collapsed ? "w-[72px]" : "w-64"
      }`}
    >
      {/* Brand */}
      <div
        className={`relative flex items-center gap-3 py-5 ${
          collapsed ? "flex-col px-2" : "px-5"
        }`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.png" alt="Ornate Solar" className="h-9 w-auto shrink-0 object-contain" />
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold leading-tight text-white">Ornate Solar</p>
            <p className="text-[11px] uppercase tracking-wide text-slate-400">Krishna Box</p>
          </div>
        )}
        {onToggle && (
          <button
            type="button"
            onClick={onToggle}
            aria-label={toggleLabel || (collapsed ? "Expand sidebar" : "Collapse sidebar")}
            title={toggleLabel || (collapsed ? "Expand sidebar" : "Collapse sidebar")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 text-slate-400 transition hover:border-orange-400/40 hover:bg-white/5 hover:text-orange-300"
          >
            {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
          </button>
        )}
        <span className="absolute inset-x-0 bottom-0 h-px bg-white/10" />
      </div>

      <nav className="scrollbar-thin flex-1 overflow-y-auto px-3 py-4">
        {!collapsed && <p className="hud-label mb-2 px-3">Workspace</p>}
        <ul className="space-y-1">
          {nav.map((item) => {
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
                  title={collapsed ? item.label : undefined}
                  className={`relative flex items-center gap-3 overflow-hidden rounded-lg py-2.5 text-sm font-medium transition ${
                    collapsed ? "justify-center px-0" : "px-3"
                  } ${active ? "nav-active text-orange-300" : "hover:bg-white/5 hover:text-white"}`}
                >
                  <Icon size={18} />
                  {!collapsed && <span>{item.label}</span>}
                </Link>
                {item.children && collapsed && (
                  <ul className="mt-1 space-y-1">
                    {item.children.map((child) => {
                      const ChildIcon = child.icon;
                      const childActive =
                        pathname === child.href || pathname.startsWith(`${child.href}/`);
                      return (
                        <li key={child.href}>
                          <Link
                            href={child.href}
                            onClick={onNavigate}
                            aria-current={childActive ? "page" : undefined}
                            title={child.label}
                            className={`relative flex items-center justify-center overflow-hidden rounded-lg py-2 text-sm font-medium transition ${
                              childActive
                                ? "nav-active text-orange-300"
                                : "text-slate-400 hover:bg-white/5 hover:text-white"
                            }`}
                          >
                            <ChildIcon size={16} />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                )}
                {item.children && !collapsed && (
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
          title={collapsed ? "Sign Out" : undefined}
          className={`flex w-full items-center gap-3 rounded-lg py-2.5 text-sm font-medium text-slate-300 transition hover:bg-red-500/10 hover:text-red-400 ${
            collapsed ? "justify-center px-0" : "px-3"
          }`}
        >
          <LogOut size={18} />
          {!collapsed && <span>Sign Out</span>}
        </button>
        {!collapsed && (
          <p className="readout mt-3 text-center text-[10px] text-slate-500">v1.0 · © Ornate Solar</p>
        )}
      </div>
    </aside>
  );
}
