"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import HealthNotifier from "@/components/HealthNotifier";
import ShellContext from "@/components/ShellContext";
import Sidebar from "@/components/Sidebar";
import useDeviceSocket from "@/hooks/useDeviceSocket";
import { isAuthenticated } from "@/lib/auth";

// The WebSocket is opened once here and shared through ShellContext, rather
// than per page: opening it inside each page would re-handshake on every
// navigation and briefly run two sockets during the transition.

export default function DashboardLayout({ children }) {
  const router = useRouter();
  const [authChecked, setAuthChecked] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  // Desktop sidebar collapsed to an icon rail; remembered across visits.
  const [navCollapsed, setNavCollapsed] = useState(false);

  useEffect(() => {
    setNavCollapsed(localStorage.getItem("sidebar-collapsed") === "1");
  }, []);

  const toggleNav = useCallback(() => {
    setNavCollapsed((prev) => {
      localStorage.setItem("sidebar-collapsed", prev ? "0" : "1");
      return !prev;
    });
  }, []);

  useEffect(() => {
    if (!isAuthenticated()) {
      router.replace("/login");
    } else {
      setAuthChecked(true);
    }
  }, [router]);

  // Held until the auth check passes, so an unauthenticated visitor never opens
  // a socket that would only be rejected.
  const live = useDeviceSocket({ enabled: authChecked });

  const openNav = useCallback(() => setMobileNavOpen(true), []);
  const shell = useMemo(
    () => ({ connected: live.connected, lastMessageAt: live.lastMessageAt, openNav }),
    [live.connected, live.lastMessageAt, openNav]
  );

  if (!authChecked) {
    return (
      <div className="flex min-h-[calc(100vh/var(--app-zoom,1))] items-center justify-center">
        <div className="h-10 w-10 animate-spin rounded-full border-4 border-orange-500 border-t-transparent" />
      </div>
    );
  }

  return (
    <ShellContext.Provider value={shell}>
      {/* Connection-health pop-ups (device offline / MQTT / server). Mounted
          once, inside the shell so it can read the socket state, and only
          after the auth check so it never polls without a token. */}
      <HealthNotifier />
      <div className="flex min-h-[calc(100vh/var(--app-zoom,1))]">
        <div className="sticky top-0 hidden h-[calc(100vh/var(--app-zoom,1))] md:block">
          <Sidebar collapsed={navCollapsed} onToggle={toggleNav} />
        </div>

        {mobileNavOpen && (
          <div className="fixed inset-0 z-40 md:hidden">
            <button
              type="button"
              aria-label="Close navigation"
              onClick={() => setMobileNavOpen(false)}
              className="absolute inset-0 bg-slate-900/50"
            />
            <div className="absolute inset-y-0 left-0 h-full">
              <Sidebar
                onNavigate={() => setMobileNavOpen(false)}
                onToggle={() => setMobileNavOpen(false)}
                toggleLabel="Close navigation"
              />
            </div>
          </div>
        )}

        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </ShellContext.Provider>
  );
}
