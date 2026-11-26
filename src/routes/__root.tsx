import { BootIntro } from "@/components/BootIntro";
import { applyStoredLook } from "@/lib/theme";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, type ReactNode } from "react";
import { Toaster } from "@/components/ui/sonner";
import { AuthProvider } from "@/lib/auth-context";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold">Page not found</h2>
        <a
          href="/"
          className="mt-6 inline-flex rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Go home
        </a>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">This page didn't load</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
        <div className="mt-6 flex justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Try again
          </button>
          <a
            href="/"
            className="rounded-md border border-input bg-background px-4 py-2 text-sm font-medium hover:bg-accent"
          >
            Go home
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Production Scorecard" },
      {
        name: "description",
        content:
          "Enterprise plant performance dashboard — daily entries, MTD analytics, downtime pareto.",
      },
      { property: "og:title", content: "Production Scorecard" },
      { name: "twitter:title", content: "Production Scorecard" },
      {
        property: "og:description",
        content:
          "Enterprise plant performance dashboard — daily entries, MTD analytics, downtime pareto.",
      },
      {
        name: "twitter:description",
        content:
          "Enterprise plant performance dashboard — daily entries, MTD analytics, downtime pareto.",
      },
      {
        property: "og:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/0c59f58b-64f7-4d40-9235-19d2b7f17ca6/id-preview-49e09aba--96944161-c897-479b-a976-2c27235d661f.lovable.app-1782841761659.png",
      },
      {
        name: "twitter:image",
        content:
          "https://pub-bb2e103a32db4e198524a2e9ed8f35b4.r2.dev/0c59f58b-64f7-4d40-9235-19d2b7f17ca6/id-preview-49e09aba--96944161-c897-479b-a976-2c27235d661f.lovable.app-1782841761659.png",
      },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:type", content: "website" },
      // Installable web app: on iPhone, web push only works once the site is
      // added to the Home Screen and opened from there (standalone).
      { name: "theme-color", content: "#070b17" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-title", content: "Delta Sweets" },
      { name: "apple-mobile-web-app-status-bar-style", content: "default" },
    ],
    links: [
      // Fira Sans / Fira Code come from this site (@font-face in styles.css):
      // the CSP only allows 'self'. Preload the two weights every page uses.
      {
        rel: "preload",
        href: "/fonts/fira-sans-latin-400-normal.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      {
        rel: "preload",
        href: "/fonts/fira-sans-latin-600-normal.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
      { rel: "icon", type: "image/png", sizes: "16x16", href: "/favicon-16.png" },
      { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon-32.png" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png" },
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  // No className on <html>: the look (Night = the "dark" class) is set by the
  // head script before the first paint and by applyStoredLook after React
  // renders <html> (src/lib/theme.ts). A className="dark" prop here forced
  // Night back on every load, undoing a saved Day.
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <HeadContent />
        {/* Night or Day before the first paint (public/theme-boot.js). A file,
            not an inline script: the CSP allows scripts from 'self' only. */}
        <script src="/theme-boot.js" />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // The saved Night / Day, again after React's first render of <html>.
  useLayoutEffect(applyStoredLook, []);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Outlet />
        <BootIntro />
        <Toaster richColors position="top-right" />
      </AuthProvider>
    </QueryClientProvider>
  );
}
