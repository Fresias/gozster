/**
 * Fecha y hora en la zona del gimnasio (ADR-007 T07, GOZS-1545): lo mínimo que necesitan el armazón
 * de Studio, Inicio y los stores, separado de `clases.ts` (reglas de clases y lecturas) para que
 * `claveDia` no arrastre todo el módulo de clases al JS inicial. `clases.ts` lo reexporta.
 */
// Todo en hora argentina, igual que las RPC del backend.
export const ZONA_GIMNASIO = "America/Argentina/Buenos_Aires";

export const DIAS_ISO = ["", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"] as const;
export const DIA_CORTO_A_ISO: Record<string, number> = {
  Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7,
};

const formatoPartes = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONA_GIMNASIO,
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export interface PartesLocales {
  anio: number;
  mes: number;
  dia: number;
  diaSemana: number; // ISO: 1 = lunes ... 7 = domingo
  hora: number;
  minuto: number;
  segundo: number;
}

export function partesLocales(fecha: Date): PartesLocales {
  const p: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const { type, value } of formatoPartes.formatToParts(fecha)) p[type] = value;
  return {
    anio: Number(p.year),
    mes: Number(p.month),
    dia: Number(p.day),
    diaSemana: DIA_CORTO_A_ISO[p.weekday ?? ""] ?? 1,
    hora: Number(p.hour),
    minuto: Number(p.minute),
    segundo: Number(p.second),
  };
}

/** Fecha local "YYYY-MM-DD" del instante en el gimnasio. */
export function claveDia(fecha: Date | string): string {
  const p = partesLocales(new Date(fecha));
  return `${p.anio}-${String(p.mes).padStart(2, "0")}-${String(p.dia).padStart(2, "0")}`;
}

/** "HH:MM" en hora del gimnasio. */
export function horaLocal(fecha: Date | string): string {
  const p = partesLocales(new Date(fecha));
  return `${String(p.hora).padStart(2, "0")}:${String(p.minuto).padStart(2, "0")}`;
}
