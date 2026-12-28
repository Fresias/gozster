import { horaLocal } from "@/lib/clases";

export const MESES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

export function numeroSemanaIso(fecha: Date): number {
  const target = new Date(Date.UTC(fecha.getFullYear(), fecha.getMonth(), fecha.getDate()));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  return Math.ceil(((target.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function diaIsoDeFecha(fechaStr: string): number {
  if (!fechaStr) return 1;
  const d = new Date(`${fechaStr}T12:00:00-03:00`);
  if (Number.isNaN(d.getTime())) return 1;
  const day = d.getUTCDay();
  return day === 0 ? 7 : day;
}

export function parseHoraMinutoLocal(fechaIso: string): { hora: number; minuto: number } {
  const [hStr, mStr] = horaLocal(fechaIso).split(":");
  return { hora: Number(hStr) || 0, minuto: Number(mStr) || 0 };
}
