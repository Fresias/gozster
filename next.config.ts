import path from "node:path";
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

// Origen de Supabase (REST, Storage, Edge Functions) y su Realtime (ws en http local, wss en https).
let supabaseOrigins = "https://*.supabase.co wss://*.supabase.co";
// Storage de Supabase para img-src (sin ws/wss).
let supabaseHttpOrigins = "https://*.supabase.co";
try {
  const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  const wsProtocol = url.protocol === "http:" ? "ws:" : "wss:";
  supabaseOrigins += ` ${url.origin} ${wsProtocol}//${url.host}`;
  supabaseHttpOrigins += ` ${url.origin}`;
} catch {
  // Sin URL válida: queda el comodín de *.supabase.co.
}

// GOZS-1719: imágenes solo de Storage, miniaturas de YouTube y las fotos de la landing (Unsplash).
const imgOrigins = `${supabaseHttpOrigins} https://img.youtube.com https://i.ytimg.com https://images.unsplash.com`;

// GOZS-1720: hCaptcha (login y recuperación) carga script, estilos, iframe y llamadas a su API.
const hcaptchaOrigins = "https://hcaptcha.com https://*.hcaptcha.com";

// Next.js App Router inyecta scripts/estilos inline, por eso 'unsafe-inline'.
// 'unsafe-eval' solo en desarrollo (React Refresh).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} ${hcaptchaOrigins}`,
  `style-src 'self' 'unsafe-inline' ${hcaptchaOrigins}`,
  `img-src 'self' data: blob: ${imgOrigins}`,
  "media-src 'self' blob: https://*.supabase.co",
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigins} ${hcaptchaOrigins}${isDev ? " ws://localhost:* http://localhost:*" : ""}`,
  `frame-src https://www.youtube-nocookie.com https://www.youtube.com ${hcaptchaOrigins}`,
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

const nextAgentRules = process.env.NEXT_AGENT_RULES === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // L-005: `next dev` reescribía AGENTS.md (archivo generado por el arnés) con sus bloques `nextjs-agent-rules`
  // y `nextjs-agent-upgrade`, y dejaba el árbol sucio tras cada corrida. Opciones documentadas en
  // node_modules/next/dist/docs/app/api-reference/config/next-config-js/{agentRules,agentUpgrade}.md.
  // NEXT_AGENT_RULES=1 las reactiva.
  agentRules: nextAgentRules,
  // GOZS-1547: desactiva el botón flotante de Next DevTools (<nextjs-portal>) en corridas E2E
  // para que no tape la barra inferior móvil (390×844) en `next dev`.
  ...(process.env.E2E_DISABLE_DEV_INDICATORS === "1" ? { devIndicators: false as const } : {}),
  // GOZS-1540 (ADR-007 T03): React Compiler estable vía Babel + SWC (sin experimental.turbopackRustReactCompiler).
  reactCompiler: true,
  // `*.dev.tsx` (p. ej. la galería en src/app/dev/galeria) solo existe fuera de producción.
  pageExtensions: isDev ? ["tsx", "ts", "jsx", "js", "dev.tsx"] : ["tsx", "ts", "jsx", "js"],
  // GOZS-1444 (ADR-006): el armazón de Studio se prerenderiza y sale del CDN; lo que depende del
  // entrenador llega por streaming dentro de <Suspense>. El prefetch trae solo la parte estática.
  cacheComponents: true,
  partialPrefetching: true,
  // Router Cache: 30 min para rutas estáticas ("use client" en /athlete/* y /studio/documentacion)
  // manteniendo dynamic: 0 para evitar datos obsoletos en Coach Studio.
  experimental: {
    ...(nextAgentRules ? {} : { agentUpgrade: false as const }),
    staleTimes: {
      static: 1800,
      dynamic: 0,
    },
  },
  // Fail-closed: sin entorno explícito en build de producción => "production".
  env: {
    NEXT_PUBLIC_APP_ENV:
      process.env.NEXT_PUBLIC_APP_ENV ??
      process.env.VERCEL_ENV ??
      (process.env.NODE_ENV === "production" ? "production" : "development"),
    // SHA del deploy para el DevEnvBadge (vacío => sin sufijo).
    NEXT_PUBLIC_GIT_COMMIT_SHA:
      process.env.NEXT_PUBLIC_GIT_COMMIT_SHA ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "",
  },
  outputFileTracingRoot: path.join(__dirname),
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
