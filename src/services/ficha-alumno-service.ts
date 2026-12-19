import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type {
  AlumnoCuestionarioInicial,
  Database,
  DiaRutina,
  EjercicioEnRutina,
  Json,
} from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

/**
 * OPT-03 (GOZS-1654): todo lo de `public.ficha_alumno` vive acá y el store lo carga con `import()` al abrir
 * una ficha, para que no sume al JS inicial de `/studio` (presupuesto de `check-bundle-budget`).
 */

/** OPT-03: cursor del historial de la ficha (clave `(fecha, id)`, de la más nueva a la más vieja). */
export interface CursorHistorialFicha {
  fecha: string;
  id: string;
}

/** OPT-03: entrada de `public.ficha_alumno(p_alumno_id, p_sesiones)`. */
export interface PaginaFichaAlumno {
  limite?: number;
  cursor?: CursorHistorialFicha | null;
  /** true al pedir más sesiones por scroll: la respuesta trae solo `historial`. */
  soloHistorial?: boolean;
}

/** OPT-03: marcas sobre todo el historial (no solo lo cargado). */
export interface MarcasFichaAlumno {
  /** Mejor peso por (ejercicio, repeticiones): el 1RM se calcula en el cliente con `formulas-1rm`. */
  mejores: { ejercicio_id: string; ejercicioNombre: string; reps: number; peso_kg: number }[];
  /** Sesiones en las que un ejercicio superó su mejor peso de todas las sesiones anteriores. */
  prs: { sesion_id: string; ejercicio_id: string; peso_kg: number }[];
}

/** OPT-03: la ficha del alumno en un pedido. Los bloques que no sean `historial` faltan con `soloHistorial`. */
export interface FichaAlumnoRespuesta {
  historial: HistoricalLoadEntry[];
  siguiente: CursorHistorialFicha | null;
  adherencia?: { fechas: string[]; primera: string | null };
  cuestionario?: AlumnoCuestionarioInicial | null;
  cuestionarioRequerido?: boolean | null;
  rutinas?: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };
  totalSesiones?: number;
  marcas?: MarcasFichaAlumno;
}

/** Error de la ficha: `sinAcceso` cuando la base respondió 42501 (entrenador ajeno). */
export class FichaAlumnoError extends Error {
  constructor(
    message: string,
    readonly sinAcceso: boolean,
  ) {
    super(message);
    this.name = "FichaAlumnoError";
  }
}

/**
 * OPT-03 (GOZS-1654): historial paginado, adherencia, cuestionario y rutinas del alumno en 1 RPC.
 * Reemplaza 8 a 12 lecturas sueltas al abrir la ficha. Lanza `FichaAlumnoError` si la lectura falla.
 */
export async function fetchFichaAlumno(
  alumnoId: string,
  pagina?: PaginaFichaAlumno,
  clientParam?: SupabaseClient<Database>,
): Promise<FichaAlumnoRespuesta> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const p_sesiones = pagina
    ? ({
        limite: pagina.limite ?? null,
        cursor: pagina.cursor ?? null,
        solo_historial: pagina.soloHistorial ?? false,
      } as Json)
    : undefined;
  const { data, error } = await client.rpc("ficha_alumno", {
    p_alumno_id: alumnoId,
    ...(p_sesiones !== undefined ? { p_sesiones } : {}),
  });
  if (error || !data || typeof data !== "object") {
    const sinAcceso = (error as { code?: string } | null)?.code === "42501";
    throw new FichaAlumnoError(
      sinAcceso ? "No tenés acceso a la ficha de este alumno." : "No pudimos cargar la ficha del alumno.",
      sinAcceso,
    );
  }
  type Bruta = {
    historial?: { filas?: HistoricalLoadEntry[] | null; siguiente?: CursorHistorialFicha | null };
    adherencia?: { fechas?: string[] | null; primera?: string | null };
    cuestionario?: AlumnoCuestionarioInicial | null;
    cuestionario_requerido?: boolean | null;
    rutinas?: { dias?: DiaRutina[] | null; ejercicios_en_rutina?: EjercicioEnRutina[] | null };
    total_sesiones?: number | null;
    marcas?: { mejores?: MarcasFichaAlumno["mejores"] | null; prs?: MarcasFichaAlumno["prs"] | null };
  };
  const r = data as unknown as Bruta;
  return {
    historial: r.historial?.filas ?? [],
    siguiente: r.historial?.siguiente ?? null,
    ...(r.adherencia
      ? { adherencia: { fechas: r.adherencia.fechas ?? [], primera: r.adherencia.primera ?? null } }
      : {}),
    ...("cuestionario" in r ? { cuestionario: r.cuestionario ?? null } : {}),
    ...("cuestionario_requerido" in r ? { cuestionarioRequerido: r.cuestionario_requerido ?? null } : {}),
    ...(r.rutinas
      ? { rutinas: { dias: r.rutinas.dias ?? [], ejerciciosEnRutina: r.rutinas.ejercicios_en_rutina ?? [] } }
      : {}),
    ...(typeof r.total_sesiones === "number" ? { totalSesiones: r.total_sesiones } : {}),
    ...(r.marcas
      ? {
          marcas: {
            // numeric llega como número en jsonb; se normaliza por si un proxy lo serializa como texto.
            mejores: (r.marcas.mejores ?? []).map((m) => ({ ...m, peso_kg: Number(m.peso_kg), reps: Number(m.reps) })),
            prs: (r.marcas.prs ?? []).map((m) => ({ ...m, peso_kg: Number(m.peso_kg) })),
          },
        }
      : {}),
  };
}


type EstadoFichaParcial = {
  historialCargas: Record<string, HistoricalLoadEntry[]>;
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
};

/**
 * Cambios del store con la primera página de la ficha. Los días y ejercicios de los planes del alumno
 * reemplazan a los que había y el resto queda; `arbolRutinasPendiente` no se toca (el árbol global sigue
 * sin cargar y Rutinas lo pide igual).
 */
export function cambiosFichaCargada(prev: EstadoFichaParcial, alumnoId: string, res: FichaAlumnoRespuesta) {
  const cambios: Partial<EstadoFichaParcial> = {
    historialCargas: { ...prev.historialCargas, [alumnoId]: res.historial },
  };
  if (res.rutinas) {
    const planesFicha = new Set(res.rutinas.dias.map((d) => d.plan_id));
    const diasViejosFicha = new Set(prev.dias.filter((d) => planesFicha.has(d.plan_id)).map((d) => d.id));
    const diasNuevos = new Set(res.rutinas.dias.map((d) => d.id));
    cambios.dias = [...prev.dias.filter((d) => !planesFicha.has(d.plan_id)), ...res.rutinas.dias];
    cambios.ejerciciosEnRutina = [
      ...prev.ejerciciosEnRutina.filter((e) => !diasViejosFicha.has(e.dia_id) && !diasNuevos.has(e.dia_id)),
      ...res.rutinas.ejerciciosEnRutina,
    ];
  }
  return cambios;
}

/** Suma una página del historial sin repetir sesiones. */
export function sumarPaginaHistorial(previas: HistoricalLoadEntry[], pagina: HistoricalLoadEntry[]): HistoricalLoadEntry[] {
  const vistos = new Set(previas.map((e) => e.sesion.id));
  return [...previas, ...pagina.filter((e) => !vistos.has(e.sesion.id))];
}

/** true si el error de la ficha fue 42501 (entrenador sin acceso a ese alumno). */
export function esSinAccesoFicha(e: unknown): boolean {
  return e instanceof FichaAlumnoError && e.sinAcceso;
}
