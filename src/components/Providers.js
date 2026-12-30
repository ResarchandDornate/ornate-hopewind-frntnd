"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";

import ConnectionGuard from "@/components/ConnectionGuard";
import { HEALTH_TOASTER_ID } from "@/lib/toast";
import ThemeProvider, { useTheme } from "@/components/ThemeProvider";

export default function Providers({ children }) {
  // Lazy-init so a single client instance is shared for the page load.
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 5 * 1000,
            retry: 1,
            // Background tabs get their timers throttled, so a dashboard left
            // open elsewhere falls behind. Re-sync the moment it regains focus.
            refetchOnWindowFocus: true,
          },
        },
      })
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        {children}
        <ThemedToaster />
        {/* Mounted at the root, above the route tree, so the popup also covers
            the login and signup screens — losing the connection while signing
            in is exactly when "wrong password" would be the wrong message. */}
        <ConnectionGuard />
      </ThemeProvider>
    </QueryClientProvider>
  );
}

/**
 * Sonner paints its own surface, so it has to be told the theme explicitly -
 * left on its default the toasts stay white on a dark dashboard.
 */
function ThemedToaster() {
  const { theme } = useTheme();
  return (
    <>
      <Toaster position="top-center" theme={theme} richColors closeButton />
      {/* Health pop-ups (HealthNotifier, toasterId HEALTH_TOASTER_ID) are
          persistent and re-pop, so they live in a bottom corner: at the top
          they would cover the sticky Topbar and, on phones, its menu button.
          visibleToasts: sonner's default of 3 would hide the 4th+ - the server
          toast, pipeline toasts, 3 device toasts and "+N more" can coexist. */}
      <Toaster
        id={HEALTH_TOASTER_ID}
        position="bottom-right"
        theme={theme}
        richColors
        closeButton
        visibleToasts={6}
      />
    </>
  );
}
