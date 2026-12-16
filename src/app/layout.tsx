import type { Metadata, Viewport } from "next";
import { ServiceWorkerRegister } from "@/components/pwa/service-worker-register";
import { DevEnvBadge } from "@/components/dev-env-badge";
import { WebVitalsDiferido } from "@/components/perf/web-vitals-diferido";
import "./globals.css";

export const metadata: Metadata = {
  title: "GOZSter — Strength & Coaching Platform",
  description:
    "Plataforma web (Coach Studio) y mobile PWA Offline-First (Athlete App) para entrenamientos de fuerza.",
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    title: "GOZSter",
    statusBarStyle: "black-translucent",
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
    // GOZS-1441: el service worker guarda los estáticos del shell en un caché por build.
    "gozs-build": process.env.NEXT_PUBLIC_GIT_COMMIT_SHA || "sin-build",
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAFAFA" },
    { media: "(prefers-color-scheme: dark)", color: "#09090B" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

const themeInitScript = `(function(){try{var t=localStorage.getItem('gozster-theme');var d=t?t==='dark':window.matchMedia('(prefers-color-scheme: dark)').matches;if(d){document.documentElement.classList.add('dark')}else{document.documentElement.classList.remove('dark')}var c=d?'#09090B':'#FAFAFA';var ms=document.querySelectorAll('meta[name="theme-color"]');for(var i=0;i<ms.length;i++){ms[i].setAttribute('content',c)}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-dvh bg-background text-foreground transition-colors duration-150">
        <ServiceWorkerRegister />
        <WebVitalsDiferido />
        <DevEnvBadge />
        {children}
      </body>
    </html>
  );
}
