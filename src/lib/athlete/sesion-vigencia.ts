import { claveDia } from "@/lib/clases";

/** Antigüedad máxima (12 h) para retomar una sesión en curso persistida en cliente. */
export const MAX_ANTIGUEDAD_SESION_MS = 12 * 60 * 60 * 1000;

/** Duración máxima plausible (6 h = 360 min) en cliente (compatible con CHECK DB <= 480). */
export const MAX_DURACION_SESION_MIN = 360;

export interface SesionParaTiempo {
  fecha?: string | null;
  ejercicios?: ReadonlyArray<{
    series?: ReadonlyArray<{
      completada?: boolean;
      completedAt?: string | null;
    }>;
  }>;
}

function obtenerRangoSeriesCompletadasMs(
  session: SesionParaTiempo | null | undefined,
): { earliestMs: number | null; latestMs: number | null } {
  let earliest = Infinity;
  let latest = -Infinity;
  for (const ej of session?.ejercicios ?? []) {
    for (const s of ej.series ?? []) {
      if (!s.completada || !s.completedAt) continue;
      const ms = Date.parse(s.completedAt);
      if (Number.isFinite(ms) && ms > 0) {
        if (ms < earliest) earliest = ms;
        if (ms > latest) latest = ms;
      }
    }
  }
  return {
    earliestMs: Number.isFinite(earliest) ? earliest : null,
    latestMs: Number.isFinite(latest) ? latest : null,
  };
}

function normalizarClaveFechaSesion(fecha: string | null | undefined): string | null {
  if (!fecha || typeof fecha !== "string") return null;
  const trimmed = fecha.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isFinite(parsed)) return null;
  return claveDia(new Date(parsed));
}

/**
 * Determina si una sesión en curso persistida en `localStorage` sigue vigente para retomarse:
 * caduca si pertenece a un día calendario anterior (zona AR vía `claveDia`) o supera 12 h
 * desde su inicio (`sessionStartedAt` o `completedAt` más temprano; fallback a `session.fecha`).
 */
export function esSesionEnCursoVigente(
  session: SesionParaTiempo | null | undefined,
  sessionStartedAt: number | null | undefined,
  ahoraMs: number = Date.now(),
): boolean {
  if (!session) return false;
  const hoyAr = claveDia(new Date(ahoraMs));

  const startedMs =
    typeof sessionStartedAt === "number" &&
    Number.isFinite(sessionStartedAt) &&
    sessionStartedAt > 0
      ? sessionStartedAt
      : null;

  const { earliestMs } = obtenerRangoSeriesCompletadasMs(session);
  const inicioMs =
    startedMs !== null && earliestMs !== null
      ? Math.min(startedMs, earliestMs)
      : (startedMs ?? earliestMs);

  if (inicioMs !== null) {
    if (claveDia(new Date(inicioMs)) < hoyAr) return false;
    if (ahoraMs - inicioMs > MAX_ANTIGUEDAD_SESION_MS) return false;
    return true;
  }

  const fechaClave = normalizarClaveFechaSesion(session.fecha);
  if (fechaClave !== null && fechaClave < hoyAr) {
    return false;
  }

  return true;
}

/**
 * Calcula la duración de una sesión en minutos acotada a `MAX_DURACION_SESION_MIN`.
 * Si `endedAt - startMs` supera el tope, intenta recuperar el lapso real entre el
 * `completedAt` más temprano y el más tardío de las series completadas (si cae en `[1, 360]`),
 * y en última instancia acota a `MAX_DURACION_SESION_MIN`.
 */
export function calcularDuracionMinutos(
  sessionStartedAt: number | null | undefined,
  session: SesionParaTiempo,
  endedAt: number = Date.now(),
): number | null {
  const { earliestMs, latestMs } = obtenerRangoSeriesCompletadasMs(session);

  const startMs =
    typeof sessionStartedAt === "number" &&
    Number.isFinite(sessionStartedAt) &&
    sessionStartedAt > 0
      ? sessionStartedAt
      : earliestMs;

  if (startMs === null) return null;

  const elapsedMinutes = Math.round(Math.max(0, endedAt - startMs) / 60_000);
  if (elapsedMinutes <= MAX_DURACION_SESION_MIN) {
    return Math.max(1, elapsedMinutes);
  }

  if (earliestMs !== null && latestMs !== null && latestMs >= earliestMs) {
    const spanMinutes = Math.round((latestMs - earliestMs) / 60_000);
    if (spanMinutes >= 1 && spanMinutes <= MAX_DURACION_SESION_MIN) {
      return spanMinutes;
    }
  }

  return MAX_DURACION_SESION_MIN;
}

/**
 * Formatea un cronómetro de sesión en segundos como `MM:SS` por debajo de 60 minutos (`< 3600 s`)
 * y como `H:MM:SS` (ej. `1:05:12`) a partir de `>= 3600 s`.
 */
export function formatearCronometroSesion(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Sanea `duracion_minutos` antes de persistir en `registro_sesiones` (CHECK DB `[0, 480]`):
 * no finito o negativo → `null`; por encima del tope → `MAX_DURACION_SESION_MIN`.
 * Cubre sesiones/colas offline previas al tope que arrastran miles de minutos.
 */
export function acotarDuracionParaPersistir(minutos: number | null | undefined): number | null {
  if (typeof minutos !== "number" || !Number.isFinite(minutos) || minutos < 0) return null;
  return Math.min(MAX_DURACION_SESION_MIN, Math.round(minutos));
}
