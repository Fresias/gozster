import type { Ejercicio } from "@/types/database.types";
import {
  coincideBusquedaEjercicio,
  nivelCoincidenciaNombre,
  normalizarBusqueda,
} from "@/lib/buscar-ejercicio";

type EjercicioSugerible = Pick<
  Ejercicio,
  "id" | "nombre" | "patron_movimiento" | "enfoque" | "grupo_muscular_macro" | "archivado"
> &
  Partial<Ejercicio>;

/** 0 mismo patrón y enfoque · 1 mismo patrón · 2 mismo grupo muscular · 3 sin afinidad. */
export function afinidadSustituto(actual: EjercicioSugerible, candidato: EjercicioSugerible): 0 | 1 | 2 | 3 {
  const igual = (a?: string | null, b?: string | null) =>
    Boolean(a && b) && normalizarBusqueda(a!) === normalizarBusqueda(b!);
  const mismoPatron = igual(actual.patron_movimiento, candidato.patron_movimiento);
  if (mismoPatron && igual(actual.enfoque, candidato.enfoque)) return 0;
  if (mismoPatron) return 1;
  const grupos = new Set((actual.grupo_muscular_macro ?? []).map(normalizarBusqueda));
  if ((candidato.grupo_muscular_macro ?? []).some((g) => grupos.has(normalizarBusqueda(g)))) return 2;
  return 3;
}

/**
 * GOZS-1500: alternativas para sustituir un ejercicio de la rutina.
 * Sin búsqueda: solo los afines (patrón+enfoque, patrón, grupo muscular), en ese orden.
 * Con búsqueda: cualquier ejercicio que coincida, primero por nombre (exacto/empieza/contiene)
 * y dentro del mismo nivel por afinidad. Excluye el ejercicio actual y los archivados.
 */
export function sugerirSustitutos<T extends EjercicioSugerible>(
  actual: EjercicioSugerible | null | undefined,
  catalogo: readonly T[],
  busqueda = "",
): T[] {
  const hayBusqueda = normalizarBusqueda(busqueda) !== "";
  return catalogo
    .map((ej, i) => ({
      ej,
      i,
      afinidad: actual ? afinidadSustituto(actual, ej) : 3,
      nivel: hayBusqueda ? nivelCoincidenciaNombre(ej.nombre, busqueda) : 0,
    }))
    .filter(({ ej, afinidad }) => {
      if (ej.archivado || ej.id === actual?.id) return false;
      return hayBusqueda ? coincideBusquedaEjercicio(ej, busqueda) : afinidad < 3;
    })
    .sort((a, b) => a.nivel - b.nivel || a.afinidad - b.afinidad || a.i - b.i)
    .map((x) => x.ej);
}

/**
 * Reemplaza el ejercicio de una fila de la rutina conservando todo lo prescrito
 * (series, reps, descanso, RPE, tempo, notas, superserie, posición e id de la fila).
 * Solo cambia qué ejercicio del catálogo se hace: el historial (registro_series)
 * guarda su propio ejercicio_id y no se toca.
 */
export function sustituirEjercicioEnDias<
  E extends { id: string; ejercicio_id: string; nombre: string; url_video?: string | null },
  D extends { ejercicios: E[] },
>(days: D[], filaId: string, nuevo: Pick<Ejercicio, "id" | "nombre"> & { url_video?: string | null }): D[] {
  return days.map((d) =>
    d.ejercicios.some((e) => e.id === filaId)
      ? {
          ...d,
          ejercicios: d.ejercicios.map((e) =>
            e.id === filaId
              ? { ...e, ejercicio_id: nuevo.id, nombre: nuevo.nombre, url_video: nuevo.url_video ?? null }
              : e,
          ),
        }
      : d,
  );
}
