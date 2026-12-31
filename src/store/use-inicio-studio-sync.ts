import { create } from "zustand";

/**
 * ADR-007 T10b (GOZS-1560, spec OPT-02): bloques del Inicio que viajan en `sync_studio` y se
 * guardan en el snapshot local (`gozs-studio-snapshot-v1`).
 *
 * `StudioLocalFirstProvider` los publica acá al aplicar el snapshot (antes del primer cuadro) y al
 * recibir cada `sync_studio`. Los consumidores (molestias, KPIs, clases de hoy, estancados y
 * «También entrena») pintan desde acá sin esqueleto y no repiten su lectura aparte: la
 * revalidación es el próximo `sync_studio` (montaje y foco). `null` = el bloque no llegó (llamador
 * viejo, bloque con error o sin proveedor): el consumidor hace su lectura de siempre.
 *
 * Sin persistir: el dato vive en el snapshot por `userId` y se purga con él (R-01).
 */

export const CLAVES_BLOQUES_INICIO = [
  "dolor_activo",
  "clases_hoy",
  "estancados",
  "kpis_mes",
  // Inicio · «Entrenando ahora» y «Actividad» (20261231266000): mismo viaje, misma copia local.
  "entrenando_ahora",
  "actividad",
] as const;
export type ClaveBloqueInicio = (typeof CLAVES_BLOQUES_INICIO)[number];

export interface BloqueClasesHoy {
  /** Día de Buenos Aires (YYYY-MM-DD) que fijó el servidor. */
  dia: string;
  clases: unknown[];
  reservas: Array<{
    id: string;
    clase_id: string;
    alumno_id: string;
    estado: string;
    created_at: string;
    updated_at: string;
  }>;
}

export interface BloqueEstancado {
  alumno_id: string;
  dias_sin_pr: number;
}

export interface BloqueKpisMes {
  desde: string;
  hasta: string;
  fila: Record<string, unknown> | null;
}

/** Sesiones en curso con su resumen (sin series). Se lee con `leerEntrenandoAhora` de `@/lib/inicio-en-vivo`. */
export interface BloqueEntrenandoAhora {
  total: number;
  sesiones: unknown[];
}

/** Avisos de «Actividad» de quien pidió. Se lee con `leerActividad` de `@/lib/inicio-en-vivo`. */
export interface BloqueActividad {
  avisos: unknown[];
}

export interface BloquesInicioStudio {
  dolor_activo?: unknown[];
  clases_hoy?: BloqueClasesHoy;
  estancados?: BloqueEstancado[];
  kpis_mes?: BloqueKpisMes;
  entrenando_ahora?: BloqueEntrenandoAhora;
  actividad?: BloqueActividad;
}

interface EstadoInicioStudioSync {
  userId: string | null;
  rol: string | null;
  dolorActivo: unknown[] | null;
  clasesHoy: BloqueClasesHoy | null;
  estancados: BloqueEstancado[] | null;
  kpisMes: BloqueKpisMes | null;
  entrenandoAhora: BloqueEntrenandoAhora | null;
  actividad: BloqueActividad | null;
  /**
   * Avisos de «Actividad» que esta persona descartó en esta pantalla y que la copia del servidor todavía
   * puede traer (un `sync_studio` que salió antes). En memoria y por cuenta: se va con el resto al salir.
   */
  descartesActividad: ReadonlySet<string>;
  tambienEntrena: boolean | null;
}

const SIN_DESCARTES: ReadonlySet<string> = new Set();

const VACIO: EstadoInicioStudioSync = {
  userId: null,
  rol: null,
  dolorActivo: null,
  clasesHoy: null,
  estancados: null,
  kpisMes: null,
  entrenandoAhora: null,
  actividad: null,
  descartesActividad: SIN_DESCARTES,
  tambienEntrena: null,
};

export const useInicioStudioSync = create<EstadoInicioStudioSync>(() => ({ ...VACIO }));

/** Publica los bloques del snapshot vigente (misma referencia = sin re-render). */
export function publicarBloquesInicio(entrada: {
  userId: string;
  rol: string | null;
  tambienEntrena: boolean | null;
  bloques: BloquesInicioStudio | undefined;
}): void {
  const b = entrada.bloques ?? {};
  const previo = useInicioStudioSync.getState();
  const siguiente: EstadoInicioStudioSync = {
    userId: entrada.userId,
    rol: entrada.rol,
    dolorActivo: b.dolor_activo ?? null,
    clasesHoy: b.clases_hoy ?? null,
    estancados: b.estancados ?? null,
    kpisMes: b.kpis_mes ?? null,
    entrenandoAhora: b.entrenando_ahora ?? null,
    actividad: b.actividad ?? null,
    descartesActividad: previo.userId === entrada.userId ? previo.descartesActividad : SIN_DESCARTES,
    tambienEntrena: entrada.tambienEntrena,
  };
  const igual = (Object.keys(siguiente) as Array<keyof EstadoInicioStudioSync>).every(
    (k) => siguiente[k] === previo[k],
  );
  if (!igual) useInicioStudioSync.setState(siguiente, true);
}

/** Cambio de cuenta, cierre de sesión o purga del snapshot: no queda nada de la cuenta anterior. */
export function olvidarBloquesInicio(): void {
  useInicioStudioSync.setState({ ...VACIO }, true);
}

/** Oculta en el acto un aviso de «Actividad» que la persona acaba de descartar (`id` del aviso). */
export function marcarDescarteActividad(avisoId: string): void {
  const previo = useInicioStudioSync.getState().descartesActividad;
  if (previo.has(avisoId)) return;
  useInicioStudioSync.setState({ descartesActividad: new Set(previo).add(avisoId) });
}

/** El descarte no llegó a guardarse: el aviso vuelve a verse. */
export function desmarcarDescarteActividad(avisoId: string): void {
  const previo = useInicioStudioSync.getState().descartesActividad;
  if (!previo.has(avisoId)) return;
  const siguiente = new Set(previo);
  siguiente.delete(avisoId);
  useInicioStudioSync.setState({ descartesActividad: siguiente });
}

/** Lectura puntual (fuera de render) de un bloque para `userId`; null si no llegó o es de otra cuenta. */
export function bloqueInicioDe<K extends keyof Omit<EstadoInicioStudioSync, "userId" | "rol" | "descartesActividad">>(
  userId: string | null | undefined,
  clave: K,
): EstadoInicioStudioSync[K] | null {
  const s = useInicioStudioSync.getState();
  if (!userId || s.userId !== userId) return null;
  return s[clave];
}
