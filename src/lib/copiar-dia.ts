// GOZS-1498: copia profunda de un día del constructor (dentro de la rutina o hacia otra).
// La copia no comparte IDs con el original (los locales no son UUID: la RPC los inserta como nuevos)
// y cada superserie pasa a ser un grupo propio con un número que no usa ningún día de la rutina destino.

interface EjercicioCopiable {
  id: string;
  es_superserie: boolean;
  grupo_superserie: number | null;
}

interface DiaCopiable<E extends EjercicioCopiable> {
  id: string;
  nombre: string;
  orden: number;
  ejercicios: E[];
}

let secuencia = 0;
/** ID local del constructor ("builder-day-…", "be-…"): nunca coincide con un UUID persistido. */
const idLocal = (prefijo: string) => `${prefijo}-${Date.now()}-${++secuencia}`;

/** Copia `dia` para insertarlo entre `diasDestino`: IDs nuevos y grupos de superserie propios. */
export function copiarDia<E extends EjercicioCopiable, D extends DiaCopiable<E>>(
  dia: D,
  diasDestino: D[],
  nombre: string = dia.nombre,
): D {
  let max = Math.max(0, ...diasDestino.flatMap((d) => d.ejercicios.map((e) => e.grupo_superserie ?? 0)));
  const grupos = new Map<number, number>();
  const ejercicios = dia.ejercicios.map((e) => {
    let grupo: number | null = null;
    if (e.grupo_superserie !== null) {
      if (!grupos.has(e.grupo_superserie)) grupos.set(e.grupo_superserie, ++max);
      grupo = grupos.get(e.grupo_superserie)!;
    }
    return { ...e, id: idLocal("be"), grupo_superserie: grupo };
  });
  return { ...dia, id: idLocal("builder-day"), nombre, ejercicios };
}

const renumerar = <D extends { orden: number }>(dias: D[]) => dias.map((d, i) => ({ ...d, orden: i + 1 }));

/** "Duplicar día": la copia entra justo a continuación del original. */
export function duplicarDia<E extends EjercicioCopiable, D extends DiaCopiable<E>>(dias: D[], index: number): D[] {
  const dia = dias[index];
  if (!dia) return dias;
  const copia = copiarDia<E, D>(dia, dias, `${dia.nombre.trim() || "Día"} (copia)`);
  return renumerar([...dias.slice(0, index + 1), copia, ...dias.slice(index + 1)]);
}

/** "Copiar día a otra rutina": la copia entra al final de la rutina destino. */
export function agregarDiaCopiado<E extends EjercicioCopiable, D extends DiaCopiable<E>>(diasDestino: D[], dia: D): D[] {
  return renumerar([...diasDestino, copiarDia<E, D>(dia, diasDestino)]);
}
