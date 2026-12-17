// Filtro "Sin entrenar +7 días" (GOZS-136): membresía activa y sin entrenar hace más de 7 días.
// GOZS-1570: los días se cuentan desde max(última sesión, fecha de alta). Misma regla que el SQL
// (`GREATEST(ultimo_entreno_at, created_at) < now() - interval '7 days'`): un alta reciente no cuenta.
export const DIAS_SIN_ENTRENAR = 7;
const DIA_MS = 86_400_000;

const instante = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
};

/** Más de 7 días desde max(última sesión, alta). Sin sesión ni alta conocidas, cuenta. */
export function superaDiasSinEntrenar(
  a: { ultimo_entreno_at?: string | null; created_at?: string | null },
  ahora: number = Date.now(),
): boolean {
  return Math.max(instante(a.ultimo_entreno_at), instante(a.created_at)) < ahora - DIAS_SIN_ENTRENAR * DIA_MS;
}

export function esSinEntrenar7d(
  a: { estado_membresia?: string | null; ultimo_entreno_at?: string | null; created_at?: string | null },
  ahora: number = Date.now(),
): boolean {
  if (a.estado_membresia !== "ACTIVA") return false;
  return superaDiasSinEntrenar(a, ahora);
}
