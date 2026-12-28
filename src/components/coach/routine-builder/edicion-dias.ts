import type { ItemSuperserie } from "@/lib/superseries";
import type { Ejercicio } from "@/types/database.types";
import type { BuilderDay, BuilderExercise } from "./constructor-tipos";

/** Operaciones puras sobre los días, compartidas por la vista clásica y el Tablero semanal sin controlar. */

export function crearDia(orden: number): BuilderDay {
  return {
    id: `builder-day-${Date.now()}`,
    nombre: `Día ${orden}`,
    orden,
    repetible: false,
    ejercicios: [],
  };
}

/**
 * Fila nueva desde el catálogo. Lo que difiere entre las dos vistas va en `inicial`: la clásica deja series y
 * reps vacías (y suma al circuito abierto); el tablero sin controlar arranca en 3 × 10, siempre suelto.
 */
export function crearEjercicio(
  ej: Ejercicio,
  inicial: Pick<BuilderExercise, "id" | "series" | "repeticiones" | "es_superserie" | "grupo_superserie">,
): BuilderExercise {
  return {
    ejercicio_id: ej.id,
    nombre: ej.nombre,
    descanso_segundos: 90,
    rpe_objetivo: null,
    tempo: "0",
    tempo_activo: false,
    force_rpe_required: false,
    notas: "",
    tipo_serie: "NORMAL",
    url_video: ej.url_video,
    tipo_medicion: "REPS",
    tiempo_objetivo_segundos: null,
    es_unilateral: false,
    ...inicial,
  };
}

/** Cambia campos de un ejercicio del día indicado. */
export function conCampos(
  days: BuilderDay[],
  diaIdx: number,
  exId: string,
  campos: Partial<BuilderExercise>,
): BuilderDay[] {
  return days.map((d, idx) =>
    idx === diaIdx
      ? { ...d, ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, ...campos } : e)) }
      : d
  );
}

/** Cambia las series de un ejercicio; desde el primero de una superserie llegan a todo el circuito. */
export function conSeries(days: BuilderDay[], diaIdx: number, exId: string, value: number | null): BuilderDay[] {
  return days.map((d, idx) => {
    if (idx !== diaIdx) return d;
    const targetEx = d.ejercicios.find((e) => e.id === exId);
    if (!targetEx) return d;

    // Propagación en superseries: si es el primer ejercicio del circuito, propaga a todos los demás del grupo
    if (targetEx.es_superserie && targetEx.grupo_superserie !== null) {
      const circuito = d.ejercicios.filter(
        (e) => e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
      );
      const esPrimero = circuito.length > 0 && circuito[0]!.id === exId;
      if (esPrimero) {
        return {
          ...d,
          ejercicios: d.ejercicios.map((e) =>
            e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
              ? { ...e, series: value }
              : e
          ),
        };
      }
    }

    return {
      ...d,
      ejercicios: d.ejercicios.map((e) => (e.id === exId ? { ...e, series: value } : e)),
    };
  });
}

const grupoDe = (e: ItemSuperserie) => (e.es_superserie ? e.grupo_superserie : null);

/**
 * Lleva `exId` al lugar de `destinoId` (arrastrar y soltar): al bajar queda después; al subir, antes.
 * Ninguna superserie se parte, para que lo que se ve sea lo que se guarda: dentro de la suya el ejercicio se
 * reordena, fuera de ella viaja la superserie entera, y una ajena se salta completa.
 */
export function llevarEjercicioA<T extends ItemSuperserie & { id: string }>(
  lista: T[],
  exId: string,
  destinoId: string,
): T[] {
  const origen = lista.findIndex((e) => e.id === exId);
  const destino = lista.findIndex((e) => e.id === destinoId);
  if (origen < 0 || destino < 0 || origen === destino) return lista;
  const grupo = grupoDe(lista[origen]!);
  const grupoDestino = grupoDe(lista[destino]!);
  const enSuGrupo = grupo !== null && grupo === grupoDestino;
  const viajan = grupo === null || enSuGrupo ? [lista[origen]!] : lista.filter((e) => grupoDe(e) === grupo);
  const resto = lista.filter((e) => !viajan.includes(e));

  const paso = destino > origen ? 1 : -1;
  let pos = resto.findIndex((e) => e.id === destinoId);
  if (!enSuGrupo && grupoDestino !== null) {
    while (resto[pos + paso] && grupoDe(resto[pos + paso]!) === grupoDestino) pos += paso;
  }
  resto.splice(paso === 1 ? pos + 1 : pos, 0, ...viajan);
  return resto;
}
