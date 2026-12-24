export function sumarUnDiaIso(fechaIso: string): string {
  const [anio = 2026, mes = 1, dia = 1] = fechaIso.slice(0, 10).split("-").map(Number);
  const next = new Date(Date.UTC(anio, mes - 1, dia + 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(next.getUTCDate()).padStart(2, "0")}`;
}
