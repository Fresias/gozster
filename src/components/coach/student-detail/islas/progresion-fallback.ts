import type { HistoricalLoadEntry } from "@/types/historial";
import { estimar1RM, type ProgresionEjercicio } from "@/lib/progresion";

/**
 * Fallback de "Fuerza y progreso": agrupa por ejercicio REAL presente en
 * `historialCargas` (ejercicio_id o nombre). Nunca inventa ejercicios.
 */
export function progresionPorEjerciciosReales(
  historialCargas: HistoricalLoadEntry[] | undefined,
  max = 6,
): ProgresionEjercicio[] {
  if (!Array.isArray(historialCargas)) return [];
  const fechaDe = (e: HistoricalLoadEntry) => e.sesion?.fecha || (e as any).fecha || "";
  const asc = [...historialCargas].sort(
    (a, b) => new Date(fechaDe(a) || 0).getTime() - new Date(fechaDe(b) || 0).getTime(),
  );

  const grupos = new Map<
    string,
    { nombre: string; series: { peso_kg: number; reps_hechas: number }[] }
  >();
  for (const entry of asc) {
    if (!Array.isArray(entry.series)) continue;
    for (const s of entry.series) {
      const nombre = (s.ejercicioNombre || (s as any).ejercicio_nombre || "").trim();
      if (!nombre) continue;
      const id = (s as any).ejercicio_id ?? (s as any).ejercicioId;
      const key = id ? String(id) : nombre.toLowerCase();
      const g: { nombre: string; series: { peso_kg: number; reps_hechas: number }[] } = grupos.get(key) ?? { nombre, series: [] };
      g.series.push({
        peso_kg: s.peso_kg ?? (s as any).peso ?? 0,
        reps_hechas: s.reps_hechas ?? (s as any).reps ?? 1,
      });
      grupos.set(key, g);
    }
  }

  return [...grupos.values()]
    .sort((a, b) => b.series.length - a.series.length)
    .slice(0, max)
    .map(({ nombre, series }) => {
      const primera = series[0]!;
      const ultima = series[series.length - 1]!;
      const ganancia = Math.round((ultima.peso_kg - primera.peso_kg) * 10) / 10;
      const progreso =
        primera.peso_kg > 0
          ? Math.round(((ultima.peso_kg - primera.peso_kg) / primera.peso_kg) * 100)
          : 0;
      return {
        nombre,
        ejercicioNombre: nombre,
        inicioKg: primera.peso_kg,
        inicioReps: primera.reps_hechas,
        inicio1RM: estimar1RM(primera.peso_kg, primera.reps_hechas, "epley"),
        actualKg: ultima.peso_kg,
        actualReps: ultima.reps_hechas,
        actual1RM: estimar1RM(ultima.peso_kg, ultima.reps_hechas, "epley"),
        gananciaKg: ganancia,
        cambioPct: progreso,
        tendencia: ganancia > 0 ? "sube" : ganancia < 0 ? "baja" : "mantiene",
        enProgresion: ganancia > 0,
      } as ProgresionEjercicio;
    });
}
