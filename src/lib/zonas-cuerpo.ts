import { normalizarBusqueda } from "@/lib/buscar-ejercicio";
import { ZONAS_LESION, type ZonaLesion } from "@/lib/cuestionario-inicial";

/**
 * Tabla ÚNICA de equivalencias entre los tres catálogos de zonas del cuerpo que tiene GOZSter. No cambia lo
 * que se guarda: cada tabla sigue con sus claves y esta tabla las pone lado a lado.
 *
 *  1. **Cuestionario inicial** (`alumno_cuestionario_inicial.zonas_lesion`, `ZONAS_LESION`): 10 zonas, con «Otra».
 *  2. **Dolor reportado** (`alumno_historial_dolor.zona_articular`, `JOINT_ZONES` de la app del alumno): 8 zonas,
 *     con «Otro»; no tiene muñeca ni espalda alta, y dice «Tobillo» donde el cuestionario dice «Tobillo o pie».
 *  3. **Catálogo de ejercicios v1.2** (`ejercicios.cuidar_molestia`, `ZONAS_MOLESTIA_V12`): qué molestia hay
 *     que cuidar en cada ejercicio.
 *
 * La matriz de «Lesiones y molestias» (Métricas) usa las zonas del cuestionario, que es el catálogo más fino:
 * todo dolor cae en una de ellas y lo que no se reconoce va a «Otra», nunca desaparece.
 *
 * El cruce con el catálogo de ejercicios es exacto, zona por zona, con la misma lectura que
 * `normalizarZonaMolestia` (catalogo-ejercicios-v12.ts) hace de la zona del dolor: «Cadera» no arrastra
 * «Cadera / flexores» ni «Ingle / aductor». «Espalda alta» y «Otra» no tienen par en el catálogo.
 *
 * Lo traba `src/__tests__/zonas-cuerpo.spec.ts`: si alguno de los tres catálogos cambia, el spec falla hasta
 * que esta tabla se ponga al día.
 */

/** Claves de `alumno_historial_dolor.zona_articular` (el CHECK de la base y `JOINT_ZONES`). */
export const ZONAS_DOLOR = ["HOMBRO", "RODILLA", "LUMBAR", "CODO", "CUELLO", "CADERA", "TOBILLO", "OTRO"] as const;
export type ZonaDolor = (typeof ZONAS_DOLOR)[number];

/** Una zona de la matriz: lleva la clave del cuestionario. */
export type ZonaCuerpoId = ZonaLesion;

export interface ZonaCuerpo {
  id: ZonaCuerpoId;
  /** Nombre completo, el del cuestionario («Muñeca o mano»). */
  nombre: string;
  /** Rótulo de columna («Muñeca»). */
  corto: string;
  /** Clave en el reporte de dolor; `null` si ese catálogo no tiene la zona. */
  dolor: ZonaDolor | null;
  /** Zona de `ejercicios.cuidar_molestia` (catálogo v1.2); `null` si no tiene par. */
  molestiaCatalogo: string | null;
}

const nombreDe = (id: ZonaLesion): string => ZONAS_LESION.find((z) => z.id === id)?.label ?? id;

function zona(id: ZonaLesion, corto: string, dolor: ZonaDolor | null, molestiaCatalogo: string | null): ZonaCuerpo {
  return { id, nombre: nombreDe(id), corto, dolor, molestiaCatalogo };
}

/** Las zonas de la matriz, de la cabeza a los pies, con «Otra» al final. */
export const ZONAS_CUERPO: readonly ZonaCuerpo[] = [
  zona("CUELLO", "Cuello", "CUELLO", "Cuello"),
  zona("HOMBRO", "Hombro", "HOMBRO", "Hombro"),
  zona("CODO", "Codo", "CODO", "Codo"),
  zona("MUNECA_MANO", "Muñeca", null, "Muñeca"),
  zona("ESPALDA_ALTA", "Espalda alta", null, null),
  zona("LUMBAR", "Lumbar", "LUMBAR", "Espalda baja"),
  zona("CADERA", "Cadera", "CADERA", "Cadera"),
  zona("RODILLA", "Rodilla", "RODILLA", "Rodilla"),
  zona("TOBILLO_PIE", "Tobillo", "TOBILLO", "Tobillo"),
  zona("OTRA", "Otra", "OTRO", null),
];

/** Adonde va lo que ningún catálogo reconoce: una zona nunca desaparece de la matriz. */
export const ZONA_OTRA: ZonaCuerpoId = "OTRA";

const POR_ID = new Map<string, ZonaCuerpo>(ZONAS_CUERPO.map((z) => [z.id, z]));
const POR_DOLOR = new Map<string, ZonaCuerpo>(ZONAS_CUERPO.flatMap((z) => (z.dolor ? [[z.dolor, z] as const] : [])));
const POR_MOLESTIA = new Map<string, ZonaCuerpo>(
  ZONAS_CUERPO.flatMap((z) => (z.molestiaCatalogo ? [[normalizarBusqueda(z.molestiaCatalogo), z] as const] : [])),
);

const clave = (valor: string | null | undefined): string => (valor ?? "").trim().toUpperCase();

/** La zona de la matriz. Un id desconocido no existe: se pide con uno de `ZONAS_CUERPO`. */
export function zonaCuerpo(id: ZonaCuerpoId): ZonaCuerpo {
  return POR_ID.get(id) ?? POR_ID.get(ZONA_OTRA)!;
}

/** De una clave de `zonas_lesion` a la zona de la matriz. Lo que no se reconoce va a «Otra». */
export function zonaDesdeCuestionario(valor: string | null | undefined): ZonaCuerpoId {
  return POR_ID.get(clave(valor))?.id ?? ZONA_OTRA;
}

/** De una clave de `zona_articular` a la zona de la matriz. «OTRO» y lo que no se reconoce van a «Otra». */
export function zonaDesdeDolor(valor: string | null | undefined): ZonaCuerpoId {
  return POR_DOLOR.get(clave(valor))?.id ?? ZONA_OTRA;
}

/**
 * Zonas de la matriz que un ejercicio pide cuidar, a partir de su `cuidar_molestia`. Las molestias del
 * catálogo sin zona en la matriz («Isquiosurales», «Agarre», «Ingle / aductor»…) no suman ninguna.
 */
export function zonasQueCuida(cuidarMolestia: readonly string[] | null | undefined): ZonaCuerpoId[] {
  const vistas = new Set<ZonaCuerpoId>();
  for (const molestia of cuidarMolestia ?? []) {
    const z = POR_MOLESTIA.get(normalizarBusqueda(String(molestia ?? "")));
    if (z) vistas.add(z.id);
  }
  return ZONAS_CUERPO.filter((z) => vistas.has(z.id)).map((z) => z.id);
}

/**
 * «a», «a y b», «a, b y c». Delante de «i» va «e» («Press e Isométrico»). La «h» no cuenta: los nombres de
 * ejercicios que empiezan con «hi» suelen venir del inglés («Hip thrust») y ahí se dice «y».
 */
export function enumerar(partes: readonly string[]): string {
  const p = partes.filter(Boolean);
  if (p.length <= 1) return p[0] ?? "";
  const ultima = p[p.length - 1]!;
  const y = /^i(?![aeo])/i.test(ultima) ? "e" : "y";
  return `${p.slice(0, -1).join(", ")} ${y} ${ultima}`;
}

/** «Rodilla», «Rodilla · Tobillo o pie»: nombres completos, en el orden de la matriz y sin repetir. */
export function listarZonas(ids: readonly ZonaCuerpoId[]): string {
  const unicas = new Set(ids);
  return ZONAS_CUERPO.filter((z) => unicas.has(z.id)).map((z) => z.nombre).join(" · ");
}
