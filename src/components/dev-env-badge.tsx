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

/**
 * GOZS-1909: con `viewportFit: "cover"` + `black-translucent` iOS dibuja la barra de estado encima de la
 * página. Con zona segura la etiqueta baja el inset y 36 px más (`min(inset, 1px) * 36` vale 36 px con
 * inset y 0 sin él): cuelga del borde inferior de la barra móvil de 48, debajo del reloj y sin tapar el
 * nombre de la organización ni los íconos de la fila. Sin zona segura queda a 4 px, como antes.
 */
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
      className="pointer-events-none fixed left-1/2 top-[calc(0.25rem+env(safe-area-inset-top,0px)+min(env(safe-area-inset-top,0px),1px)*36)] z-50 -translate-x-1/2 select-none rounded-full border border-amber-600/40 bg-amber-100 px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider text-amber-900"
    >
      {etiqueta}
    </div>
  );
}
