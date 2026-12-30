"use client";

import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";

import ConnectionGuard from "@/components/ConnectionGuard";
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
  // visibleToasts: sonner's default of 3 would hide the 4th+ toast entirely,
  // and HealthNotifier can show the server toast, pipeline toasts, 3 device
  // toasts and a "+N more" summary at once. Other pages rarely have >3 open.
  return <Toaster position="top-center" theme={theme} richColors closeButton visibleToasts={6} />;
}
