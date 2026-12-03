import * as React from "react";

/**
 * Etiqueta del entorno; `null` en producción o sin valor (fail-closed).
 * Con SHA no vacío anexa sus 7 primeros caracteres (verificación Fase 0 de @dogfood-user).
 */
export function resolverEtiquetaEntorno(appEnv?: string, commitSha?: string): string | null {
  if (!appEnv || appEnv === "production") return null;
  const base = appEnv === "preview" ? "DEV · PREVIEW" : "DEV";
  const sha = commitSha?.trim();
  return sha ? `${base} · ${sha.slice(0, 7)}` : base;
}

export function DevEnvBadge({
  appEnv = process.env.NEXT_PUBLIC_APP_ENV,
  commitSha = process.env.NEXT_PUBLIC_GIT_COMMIT_SHA,
}: {
  appEnv?: string;
  commitSha?: string;
}) {
  const etiqueta = resolverEtiquetaEntorno(appEnv, commitSha);
  if (!etiqueta) return null;
  return (
    <div
      data-testid="dev-env-badge"
      aria-label="Entorno de desarrollo"
      className="pointer-events-none fixed left-1/2 top-1 z-50 -translate-x-1/2 select-none rounded-full border border-amber-600/40 bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-amber-900"
    >
      {etiqueta}
    </div>
  );
}
