import { claveDia } from "@/lib/hora-gimnasio";
import { esUuid } from "@/lib/athlete/uuid";

/**
 * Inactividad máxima (3 h) de una sesión en curso, medida contra su última actividad
 * (`completedAt` más reciente; sin series, `sessionStartedAt`). GH #808 Parte 1.
 */
export const MAX_INACTIVIDAD_SESION_MS = 3 * 60 * 60 * 1000;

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
 * vence tras `MAX_INACTIVIDAD_SESION_MS` (3 h) sin actividad, contada desde la última serie
 * completada (o `sessionStartedAt` si aún no hay ninguna). Cruzar la medianoche AR no la vence.
 * Sin ningún timestamp (sesión preparada sin series) recurre a `session.fecha` contra el día AR.
 */
export function esSesionEnCursoVigente(
  session: SesionParaTiempo | null | undefined,
  sessionStartedAt: number | null | undefined,
  ahoraMs: number = Date.now(),
): boolean {
  if (!session) return false;

  const startedMs =
    typeof sessionStartedAt === "number" &&
    Number.isFinite(sessionStartedAt) &&
    sessionStartedAt > 0
      ? sessionStartedAt
      : null;

  const ultimaActividadMs = obtenerRangoSeriesCompletadasMs(session).latestMs ?? startedMs;
  if (ultimaActividadMs !== null) {
    return ahoraMs - ultimaActividadMs < MAX_INACTIVIDAD_SESION_MS;
  }

  const fechaClave = normalizarClaveFechaSesion(session.fecha);
  if (fechaClave !== null && fechaClave < claveDia(new Date(ahoraMs))) {
    return false;
  }

  return true;
}

/**
 * Estado local de la sesión del alumno (máquina de estados del Athlete App).
 *
 * Fuente única de verdad para decidir si `currentSession` se retoma, se descarta o bloquea
 * el cambio de día. Antes cada consumidor (cargarPlanAlumno, loadStudentSession, InicioMisDias)
 * recombinaba a mano `studentId`/UUID/`sesionesCompletadas`/vigencia/series, y cada divergencia
 * terminó en un bug (GH #769, #775, #787, #790).
 *
 *   VACIA ──empezarDia──▶ PREPARADA ──1ª serie──▶ EN_CURSO ──marcarDiaCompletado──▶ CERRADA
 *     ▲                    │                        │                                  ▲
 *     └─ ≥ 3 h sin series ─┘                        └─ ≥ 3 h sin series ─▶ PARA_CERRAR ─┘
 *                                                       (cierre automático con lo registrado)
 *
 * - `VACIA`: no es una sesión retomable de este alumno (sesión por defecto, otro alumno, id no UUID
 *   o sesión preparada sin series que venció: se descarta en silencio, sin fila en DB).
 * - `CERRADA`: ya figura en `sesionesCompletadas`; reabrir el día crea una sesión nueva.
 * - `PARA_CERRAR`: con series hechas pero ≥ 3 h sin actividad; el cliente la cierra automáticamente
 *   (`datosCierreAutomatico`) con `cierre_automatico = true` (GH #808).
 * - `PREPARADA`: abierta y vigente, sin series hechas (el cronómetro no corre).
 * - `EN_CURSO`: abierta y vigente con al menos una serie hecha.
 *
 * La pertenencia del día al plan activo (sesión "huérfana" tras un cambio de plan) no es parte
 * del estado: la decide cada consumidor porque depende del plan cargado.
 */
export type EstadoSesionLocal = "VACIA" | "CERRADA" | "PARA_CERRAR" | "PREPARADA" | "EN_CURSO";

export interface DerivarEstadoSesionInput {
  session:
    | (SesionParaTiempo & {
        id?: string | null;
        studentId?: string | null;
      })
    | null
    | undefined;
  sessionStartedAt: number | null | undefined;
  sesionesCompletadas?: ReadonlyArray<{ id: string }> | null;
  /** Si se indica, una sesión de otro alumno (o sin alumno) es `VACIA`. */
  alumnoId?: string;
  /** Si es `true`, una sesión con id no UUID (legado) es `VACIA`. */
  exigirUuid?: boolean;
  ahoraMs?: number;
}

export function derivarEstadoSesionLocal(input: DerivarEstadoSesionInput): EstadoSesionLocal {
  const { session } = input;
  if (!session) return "VACIA";
  if (input.alumnoId !== undefined && session.studentId !== input.alumnoId) return "VACIA";
  if (input.exigirUuid && !esUuid(session.id)) return "VACIA";
  if (session.id && (input.sesionesCompletadas ?? []).some((s) => s.id === session.id)) {
    return "CERRADA";
  }
  const tieneSeriesHechas = (session.ejercicios ?? []).some((ej) =>
    (ej.series ?? []).some((s) => s.completada),
  );
  if (!esSesionEnCursoVigente(session, input.sessionStartedAt, input.ahoraMs)) {
    return tieneSeriesHechas ? "PARA_CERRAR" : "VACIA";
  }
  return tieneSeriesHechas ? "EN_CURSO" : "PREPARADA";
}

/**
 * Datos del cierre automático de una sesión `PARA_CERRAR` (GH #808): `finalizadaAt` es la
 * última serie completada (no "ahora") y `duracionMinutos` el lapso primera → última serie,
 * acotado a `MAX_DURACION_SESION_MIN` (con una sola serie, `0`). Sin `completedAt` en las
 * series recurre a `sessionStartedAt`.
 */
export function datosCierreAutomatico(
  session: SesionParaTiempo,
  sessionStartedAt: number | null | undefined,
): { finalizadaAt: string; duracionMinutos: number } {
  const startedMs =
    typeof sessionStartedAt === "number" &&
    Number.isFinite(sessionStartedAt) &&
    sessionStartedAt > 0
      ? sessionStartedAt
      : null;
  const { earliestMs, latestMs } = obtenerRangoSeriesCompletadasMs(session);
  const finMs = latestMs ?? startedMs ?? Date.now();
  const inicioMs = earliestMs ?? finMs;
  const duracionMinutos = Math.min(
    MAX_DURACION_SESION_MIN,
    Math.max(0, Math.round((finMs - inicioMs) / 60_000)),
  );
  return { finalizadaAt: new Date(finMs).toISOString(), duracionMinutos };
}

/** `PREPARADA` o `EN_CURSO`: la sesión local se puede retomar tal cual. */
export function esEstadoSesionRetomable(estado: EstadoSesionLocal): boolean {
  return estado === "PREPARADA" || estado === "EN_CURSO";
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
