/**
 * GOZS-1841 (spec GOZS-1840): reglas puras del panel «Plataforma» del superadmin. Sin React ni Supabase:
 * se prueban solas y la vista solo las muestra.
 */

export { RUTA_PLATAFORMA } from "@/lib/secciones-studio";

export const SLUG_VALIDO = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

/** Error en línea del slug, o `null` si es válido (spec §3.1). Un campo vacío no es válido. */
export function errorSlug(slug: string): string | null {
  const s = slug.trim();
  if (!s) return "El slug es obligatorio";
  if (!SLUG_VALIDO.test(s)) return "Solo minúsculas, números y guiones";
  if (s.length < SLUG_MIN || s.length > SLUG_MAX) return `Entre ${SLUG_MIN} y ${SLUG_MAX} caracteres`;
  return null;
}

/** Conteos de una organización para la lista; `null` = no se pudo contar. */
export interface ConteosOrg {
  miembros: number | null;
  headCoaches: number | null;
  alumnos: number | null;
}

export type EstadoOrg = "activa" | "inactiva" | "sin_head_coach";

/**
 * Estado derivado en cliente (no hay columna de estado, spec §6.4):
 * - con equipo pero sin head coach → «Sin head coach»;
 * - sin nadie (ni equipo ni alumnos) → «Inactiva»;
 * - el resto → «Activa».
 */
export function estadoOrganizacion(c: ConteosOrg): EstadoOrg {
  if ((c.miembros ?? 0) > 0 && c.headCoaches === 0) return "sin_head_coach";
  if (c.miembros === 0 && (c.alumnos ?? 0) === 0) return "inactiva";
  return "activa";
}

export const ROTULO_ESTADO_ORG: Record<EstadoOrg, string> = {
  activa: "Activa",
  inactiva: "Inactiva",
  sin_head_coach: "Sin head coach",
};

/** Filtro en cliente del buscador de organizaciones (nombre o slug, sin acentos ni mayúsculas). */
export function filtrarOrganizaciones<T extends { nombre: string; slug: string }>(orgs: readonly T[], texto: string): T[] {
  const q = normalizar(texto);
  if (!q) return [...orgs];
  return orgs.filter((o) => normalizar(o.nombre).includes(q) || normalizar(o.slug).includes(q));
}

export function normalizar(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** Búsqueda de personas: mínimo 2 caracteres (spec §3.2). */
export const BUSQUEDA_MIN = 2;
export const busquedaValida = (texto: string) => texto.trim().length >= BUSQUEDA_MIN;

/** Texto para PostgREST `ilike`: saca los caracteres que rompen el filtro `or=(...)` o son comodines. */
export function textoParaIlike(texto: string): string {
  return texto.trim().replace(/[%_*,()\\"']/g, " ").replace(/\s+/g, " ").trim();
}

/** Días hasta que vence una invitación (mínimo 0). */
export function diasHasta(fechaIso: string | null | undefined, ahora: number): number | null {
  if (!fechaIso) return null;
  const t = Date.parse(fechaIso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.ceil((t - ahora) / 86_400_000));
}

export function iniciales(nombre: string): string {
  const partes = nombre.trim().split(/\s+/).filter(Boolean);
  if (partes.length === 0) return "?";
  const primera = partes[0]?.charAt(0) ?? "";
  const ultima = partes.length > 1 ? (partes[partes.length - 1]?.charAt(0) ?? "") : "";
  return (primera + ultima).toUpperCase();
}
