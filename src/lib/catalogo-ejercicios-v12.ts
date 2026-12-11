import type { Ejercicio } from "@/types/database.types";
import { normalizarBusqueda } from "./buscar-ejercicio";
import {
  AVISOS_POR_BLOQUE_V12,
  SUSTITUTOS_MOLESTIA_V12,
  type AvisoBloqueCatalogo,
  type ReglaSustitutoMolestia,
} from "./sustitutos-molestia-v12";

/** Textos exactos de contrato (GOZS-1391). */
export const TEXTO_EJERCICIO_PROPIO =
  "Ejercicio propio: te sugerimos usar la biblioteca oficial";
export const TEXTO_RUTINA_CON_ARCHIVADOS =
  "Esta rutina usa ejercicios archivados";

/** 11 bloques oficiales de la Enciclopedia GOZS v1.2. */
export const BLOQUES_CATALOGO_V12 = [
  { num: 1, nombre: "Bisagra de cadera" },
  { num: 2, nombre: "Rodilla dominante" },
  { num: 3, nombre: "Empuje (horizontal y vertical)" },
  { num: 4, nombre: "Tracción (vertical y horizontal)" },
  { num: 5, nombre: "Core y zona media" },
  { num: 6, nombre: "Bíceps, tríceps y hombros" },
  { num: 7, nombre: "Accesorios de tren inferior" },
  { num: 8, nombre: "Potencia, balísticos y pliometría" },
  { num: 9, nombre: "Acarreos y locomoción" },
  { num: 10, nombre: "Movilidad, prehab y flexibilidad" },
  { num: 11, nombre: "Acondicionamiento y cardio" },
] as const;

/** 12 tags oficiales de equipamiento (v1.2). */
export const EQUIPAMIENTO_TAGS_V12 = [
  "Peso corporal",
  "Barra",
  "Mancuernas",
  "Kettlebell",
  "Polea",
  "Máquina",
  "Banda elástica",
  "Anillas / TRX / Calistenia",
  "Banco / Cajón",
  "Ergómetro / Cardio",
  "Soga / Pelota / Balón",
  "Trineo / Strongman / Lastre",
] as const;

/** 12 grupos musculares macro oficiales (v1.2). */
export const GRUPOS_MUSCULARES_MACRO_V12 = [
  "Glúteos",
  "Cuádriceps",
  "Isquiosurales",
  "Cadera y aductores",
  "Gemelos y tobillo",
  "Espalda",
  "Pecho",
  "Hombros",
  "Bíceps y antebrazo",
  "Tríceps",
  "Core",
  "Cardio / Cuerpo completo",
] as const;

/** 3 niveles oficiales (v1.2). */
export const NIVELES_CATALOGO_V12 = [
  "Principiante",
  "Intermedio",
  "Avanzado",
] as const;

/** 13 zonas activas de molestia (alineadas entre cuidar_molestia y sustitutos_por_molestia). */
export const ZONAS_MOLESTIA_V12 = [
  "Espalda baja",
  "Rodilla",
  "Hombro",
  "Cadera",
  "Cadera / flexores",
  "Ingle / aductor",
  "Codo",
  "Muñeca",
  "Cuello",
  "Tobillo",
  "Tendón de Aquiles",
  "Isquiosurales",
  "Agarre",
] as const;

/** Zonas filtrables para exclusión por cuidar_molestia (incluye Dedos). */
export const MOLESTIAS_EXCLUSION_V12 = [
  ...ZONAS_MOLESTIA_V12,
  "Dedos",
] as const;

export interface FiltrosCatalogoEjercicios {
  busqueda?: string;
  bloque?: string | number | null;
  familia?: string | null;
  equipamiento?: string | null;
  grupoMuscular?: string | null;
  nivel?: string | null;
  soloUnilateral?: boolean;
  soloAltoRendimiento?: boolean;
  soloBarra?: boolean;
  excluirMolestia?: string | null;
  incluirArchivados?: boolean;
}

const EQUIVALENCIAS_GRUPO_LEGADO: Record<string, readonly string[]> = {
  piernas: [
    "piernas",
    "gluteos",
    "cuadriceps",
    "isquiosurales",
    "cadera y aductores",
    "gemelos y tobillo",
  ],
  brazos: ["brazos", "biceps", "biceps y antebrazo", "antebrazo", "triceps"],
  biceps: ["biceps", "biceps y antebrazo"],
  "biceps y antebrazo": ["biceps y antebrazo", "biceps", "antebrazo", "antebrazos"],
  pecho: ["pecho"],
  espalda: ["espalda"],
  hombros: ["hombros"],
  core: ["core"],
};

const STOPWORDS_BUSQUEDA = new Set([
  "de",
  "del",
  "la",
  "el",
  "los",
  "las",
  "con",
  "en",
  "a",
  "al",
  "y",
  "o",
  "por",
  "para",
  "sin",
  "un",
  "una",
  "c",
]);

/** Devuelve true si el ejercicio fue creado por un coach (no oficial). */
export function esEjercicioPropio(ej: Pick<Ejercicio, "creado_por">): boolean {
  return Boolean(ej.creado_por);
}

/** Devuelve true si el ejercicio está archivado y no debe ofrecerse en el catálogo seleccionable. */
export function esEjercicioArchivado(ej: Pick<Ejercicio, "archivado">): boolean {
  return ej.archivado === true;
}

/** Devuelve true si la lateralidad corresponde a trabajo unilateral o asimétrico. */
export function esLateralidadUnilateral(lateralidad?: string | null): boolean {
  if (!lateralidad) return false;
  const norm = normalizarBusqueda(lateralidad);
  return norm.includes("unilateral") || norm.includes("asimetrico");
}

/** Devuelve true si un ejercicio coincide con un grupo muscular macro (o legado de 6 grupos). */
export function coincideGrupoMuscular(
  ej: Pick<Ejercicio, "grupo_muscular_macro" | "musculos_principales" | "musculos_secundarios">,
  grupo?: string | null,
): boolean {
  if (!grupo || grupo === "Todos") return true;
  const target = normalizarBusqueda(grupo);
  if (!target) return true;

  const macro = (ej.grupo_muscular_macro ?? []).map(normalizarBusqueda).filter(Boolean);
  const principales = (ej.musculos_principales ?? []).map(normalizarBusqueda).filter(Boolean);
  const secundarios = (ej.musculos_secundarios ?? []).map(normalizarBusqueda).filter(Boolean);

  const equivalentes = EQUIVALENCIAS_GRUPO_LEGADO[target];

  if (macro.length > 0) {
    if (macro.includes(target)) return true;
    if (equivalentes && macro.some((m) => equivalentes.includes(m))) return true;
    return false;
  }

  // Fallback para ejercicios propios o fixtures legados sin grupo_muscular_macro
  const todos = [...principales, ...secundarios];
  if (todos.some((m) => m.includes(target) || target.includes(m))) return true;
  if (equivalentes) {
    return todos.some((m) => equivalentes.some((eq) => m.includes(eq)));
  }
  return false;
}

/** Normaliza una zona de molestia (ZonaArticular del alumno o nombre v1.2) al catálogo oficial. */
export function normalizarZonaMolestia(
  zonaRaw?: string | null,
  detalleRaw?: string | null,
): string | null {
  const zonaNorm = normalizarBusqueda(zonaRaw ?? "");
  const detalleNorm = normalizarBusqueda(detalleRaw ?? "");

  // 1. Coincidencia exacta con una de las 14 zonas v1.2
  for (const oficial of MOLESTIAS_EXCLUSION_V12) {
    if (normalizarBusqueda(oficial) === zonaNorm) return oficial;
  }

  // 2. Especializaciones por detalle clínico antes de caer al mapa genérico
  const combinado = `${zonaNorm} ${detalleNorm}`.trim();
  if (/ingle|aductor|pubalgia/.test(combinado)) return "Ingle / aductor";
  if (/flexor|psoas/.test(combinado)) return "Cadera / flexores";
  if (/aquiles|tendon de aquiles/.test(combinado)) return "Tendón de Aquiles";
  if (/isquio/.test(combinado)) return "Isquiosurales";
  if (/muneca/.test(combinado)) return "Muñeca";
  if (/agarre|antebrazo/.test(combinado)) return "Agarre";
  if (/dedos?/.test(combinado)) return "Dedos";

  // 3. Mapeo desde enum ZonaArticular de alumno_historial_dolor
  if (zonaNorm === "lumbar" || /espalda baja|lumbar/.test(combinado)) return "Espalda baja";
  if (zonaNorm === "rodilla" || /rodilla|patel|rotul/.test(combinado)) return "Rodilla";
  if (zonaNorm === "hombro" || /hombro|acrom|manguito/.test(combinado)) return "Hombro";
  if (zonaNorm === "cadera" || /cadera/.test(combinado)) return "Cadera";
  if (zonaNorm === "codo" || /codo|epicondil|epitrocl/.test(combinado)) return "Codo";
  if (zonaNorm === "cuello" || /cuello|cervical/.test(combinado)) return "Cuello";
  if (zonaNorm === "tobillo" || /tobillo/.test(combinado)) return "Tobillo";

  return null;
}

/**
 * Devuelve true si un ejercicio debe cuidarse ante la molestia indicada (cuidar_molestia).
 * Compara por igualdad normalizada exacta para no confundir "Cadera" con "Cadera / flexores"
 * ni "Ingle / aductor".
 */
export function ejercicioTieneMolestiaACuidar(
  ej: Pick<Ejercicio, "cuidar_molestia">,
  molestia?: string | null,
): boolean {
  if (!molestia || molestia === "Ninguna") return false;
  const target = normalizarBusqueda(normalizarZonaMolestia(molestia) ?? molestia);
  if (!target) return false;
  return (ej.cuidar_molestia ?? []).some((m) => normalizarBusqueda(m) === target);
}

/**
 * Búsqueda textual v1.2: todas las palabras deben aparecer en nombre, código,
 * alias_busqueda, músculos, familia, bloque, equipamiento o comentario.
 */
export function coincideBusquedaCatalogoV12(
  ej: Pick<
    Ejercicio,
    | "nombre"
    | "codigo"
    | "alias_busqueda"
    | "musculos_principales"
    | "musculos_secundarios"
    | "grupo_muscular_macro"
    | "familia"
    | "bloque"
    | "equipamiento_tags"
    | "comentario"
  >,
  busqueda?: string | null,
): boolean {
  const palabras = normalizarBusqueda(busqueda ?? "").split(" ").filter(Boolean);
  if (palabras.length === 0) return true;

  const texto = normalizarBusqueda(
    [
      ej.codigo ?? "",
      ej.nombre,
      ...(ej.alias_busqueda ?? []),
      ...(ej.musculos_principales ?? []),
      ...(ej.musculos_secundarios ?? []),
      ...(ej.grupo_muscular_macro ?? []),
      ej.familia ?? "",
      ej.bloque ?? "",
      ...(ej.equipamiento_tags ?? []),
      ej.comentario ?? "",
    ].join(" "),
  );

  return palabras.every((p) => texto.includes(p));
}

/**
 * Filtro maestro de ejercicios v1.2 para Biblioteca y Constructor.
 * Excluye archivados por defecto (`incluirArchivados = false`).
 */
export function filtrarCatalogoEjercicios(
  ejercicios: readonly Ejercicio[],
  filtros: FiltrosCatalogoEjercicios = {},
): Ejercicio[] {
  const bloqueFiltro =
    filtros.bloque !== null && filtros.bloque !== undefined && filtros.bloque !== "" && filtros.bloque !== "Todos"
      ? filtros.bloque
      : null;
  const bloqueNumFiltro =
    typeof bloqueFiltro === "number"
      ? bloqueFiltro
      : typeof bloqueFiltro === "string" && /^\d+$/.test(bloqueFiltro.trim())
        ? Number(bloqueFiltro.trim())
        : null;
  const bloqueNombreFiltro =
    bloqueNumFiltro === null && typeof bloqueFiltro === "string"
      ? normalizarBusqueda(bloqueFiltro)
      : null;

  const familiaNorm =
    filtros.familia && filtros.familia !== "Todas"
      ? normalizarBusqueda(filtros.familia)
      : null;
  const equipNorm =
    filtros.equipamiento && filtros.equipamiento !== "Todos"
      ? normalizarBusqueda(filtros.equipamiento)
      : null;
  const nivelNorm =
    filtros.nivel && filtros.nivel !== "Todos"
      ? normalizarBusqueda(filtros.nivel)
      : null;

  return ejercicios.filter((ej) => {
    if (!filtros.incluirArchivados && ej.archivado === true) return false;

    if (bloqueNumFiltro !== null && ej.bloque_num !== bloqueNumFiltro) return false;
    if (bloqueNombreFiltro !== null && normalizarBusqueda(ej.bloque ?? "") !== bloqueNombreFiltro) {
      return false;
    }

    if (familiaNorm !== null && normalizarBusqueda(ej.familia ?? "") !== familiaNorm) {
      return false;
    }

    if (equipNorm !== null) {
      const tags = (ej.equipamiento_tags ?? []).map(normalizarBusqueda);
      if (!tags.includes(equipNorm)) return false;
    }

    if (!coincideGrupoMuscular(ej, filtros.grupoMuscular)) return false;

    if (nivelNorm !== null && normalizarBusqueda(ej.nivel ?? "") !== nivelNorm) {
      return false;
    }

    if (filtros.soloUnilateral && !esLateralidadUnilateral(ej.lateralidad)) {
      return false;
    }

    if (filtros.soloAltoRendimiento && ej.alto_rendimiento !== true) {
      return false;
    }

    if (filtros.soloBarra && ej.usa_barra !== true) {
      return false;
    }

    if (filtros.excluirMolestia && ejercicioTieneMolestiaACuidar(ej, filtros.excluirMolestia)) {
      return false;
    }

    if (filtros.busqueda && !coincideBusquedaCatalogoV12(ej, filtros.busqueda)) {
      return false;
    }

    return true;
  });
}

/** Familias únicas ordenadas alfabéticamente para los ejercicios activos (opcionalmente filtradas por bloque). */
export function obtenerFamiliasDisponibles(
  ejercicios: readonly Ejercicio[],
  bloque?: string | number | null,
): string[] {
  const filtrados = filtrarCatalogoEjercicios(ejercicios, { bloque });
  const set = new Set<string>();
  for (const ej of filtrados) {
    const fam = ej.familia?.trim();
    if (fam) set.add(fam);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, "es"));
}

/** Resuelve regresiones y progresiones navegables de un ejercicio contra el catálogo activo. */
export function resolverRelacionesEjercicio(
  ej: Pick<Ejercicio, "regresiones_codigos" | "progresiones_codigos">,
  catalogo: readonly Ejercicio[],
): { regresiones: Ejercicio[]; progresiones: Ejercicio[] } {
  const porCodigo = new Map<string, Ejercicio>();
  for (const item of catalogo) {
    if (item.codigo && item.archivado !== true) {
      porCodigo.set(item.codigo.toUpperCase(), item);
    }
  }

  const mapear = (codigos?: string[] | null): Ejercicio[] => {
    if (!codigos || codigos.length === 0) return [];
    const vistos = new Set<string>();
    const res: Ejercicio[] = [];
    for (const c of codigos) {
      const clave = c.trim().toUpperCase();
      if (!clave || vistos.has(clave)) continue;
      const found = porCodigo.get(clave);
      if (found) {
        vistos.add(clave);
        res.push(found);
      }
    }
    return res;
  };

  return {
    regresiones: mapear(ej.regresiones_codigos),
    progresiones: mapear(ej.progresiones_codigos),
  };
}

/**
 * Busca coincidencias similares en la biblioteca oficial activa cuando el coach escribe
 * el nombre de un ejercicio propio nuevo.
 */
export function buscarCoincidenciasOficiales(
  nombreInput: string,
  catalogo: readonly Ejercicio[],
  limite: number = 4,
): Ejercicio[] {
  const norm = normalizarBusqueda(nombreInput);
  if (norm.length < 2) return [];

  const tokens = norm
    .split(" ")
    .filter((t) => t.length >= 2 && !STOPWORDS_BUSQUEDA.has(t));

  const oficiales = catalogo.filter((ej) => ej.archivado !== true && !esEjercicioPropio(ej));

  const puntuados: Array<{ ej: Ejercicio; score: number }> = [];

  for (const ej of oficiales) {
    const nombreNorm = normalizarBusqueda(ej.nombre);
    const codigoNorm = normalizarBusqueda(ej.codigo ?? "");
    const aliasesNorm = (ej.alias_busqueda ?? []).map(normalizarBusqueda);

    let score = 0;
    if (codigoNorm && codigoNorm === norm) {
      score += 100;
    } else if (nombreNorm === norm) {
      score += 95;
    } else if (nombreNorm.includes(norm) || norm.includes(nombreNorm)) {
      score += 65;
    } else if (aliasesNorm.some((a) => a.includes(norm) || (a.length >= 4 && norm.includes(a)))) {
      score += 55;
    }

    if (tokens.length > 0) {
      const textoCompleto = [nombreNorm, ...aliasesNorm, normalizarBusqueda(ej.familia ?? "")].join(" ");
      let hits = 0;
      for (const tok of tokens) {
        if (textoCompleto.includes(tok)) hits++;
      }
      if (hits > 0) {
        score += (hits / tokens.length) * 45 + hits * 6;
      }
    }

    if (score >= 25) {
      puntuados.push({ ej, score });
    }
  }

  puntuados.sort((a, b) => b.score - a.score || a.ej.nombre.localeCompare(b.ej.nombre, "es"));
  return puntuados.slice(0, limite).map((p) => p.ej);
}

/** Devuelve los ejercicios archivados referenciados por una lista de IDs de ejercicio en una rutina. */
export function obtenerEjerciciosArchivadosEnRutina(
  ejercicioIds: readonly string[],
  catalogo: readonly Ejercicio[],
): Ejercicio[] {
  if (ejercicioIds.length === 0) return [];
  const porId = new Map(catalogo.map((e) => [e.id, e]));
  const vistos = new Set<string>();
  const archivados: Ejercicio[] = [];
  for (const id of ejercicioIds) {
    if (vistos.has(id)) continue;
    const ej = porId.get(id);
    if (ej && esEjercicioArchivado(ej)) {
      vistos.add(id);
      archivados.push(ej);
    }
  }
  return archivados;
}

export interface ResultadoSustitutosMolestia {
  sustitutos: Ejercicio[];
  avisoBloque: string | null;
  reglaAplicada: { bloque_num: number; bloque: string; zona_molestia: string } | null;
  zonasDisponiblesBloque: string[];
}

/**
 * Resuelve los sustitutos oficiales para un ejercicio y una molestia a partir de las
 * 58 reglas de `sustitutos_por_molestia` y los 11 `avisos_por_bloque`.
 */
export function obtenerSustitutosPorMolestia(params: {
  ejercicioActual?: Pick<
    Ejercicio,
    "id" | "codigo" | "nombre" | "bloque_num" | "bloque" | "grupo_muscular_macro"
  > | null;
  zonaMolestia?: string | null;
  dolorDetalle?: string | null;
  catalogo: readonly Ejercicio[];
  reglas?: readonly ReglaSustitutoMolestia[];
  avisos?: readonly AvisoBloqueCatalogo[];
}): ResultadoSustitutosMolestia {
  const reglas = params.reglas && params.reglas.length > 0 ? params.reglas : SUSTITUTOS_MOLESTIA_V12;
  const avisos = params.avisos && params.avisos.length > 0 ? params.avisos : AVISOS_POR_BLOQUE_V12;

  const porCodigo = new Map<string, Ejercicio>();
  for (const ej of params.catalogo) {
    if (ej.codigo && ej.archivado !== true) {
      porCodigo.set(ej.codigo.toUpperCase(), ej);
    }
  }

  const ejActual = params.ejercicioActual ?? null;
  const actualId = ejActual?.id;
  const actualCodigo = ejActual?.codigo?.toUpperCase();
  const bloqueNum = ejActual?.bloque_num ?? null;
  const zonaOficial = normalizarZonaMolestia(params.zonaMolestia, params.dolorDetalle);

  const zonasDisponiblesBloque = bloqueNum
    ? reglas.filter((r) => r.bloque_num === bloqueNum).map((r) => r.zona_molestia)
    : Array.from(new Set(reglas.map((r) => r.zona_molestia)));

  const avisoBloque = bloqueNum
    ? (avisos.find((a) => a.bloque_num === bloqueNum)?.aviso ?? null)
    : null;

  const resolverCodigos = (codigos: readonly string[]): Ejercicio[] => {
    const vistos = new Set<string>();
    const res: Ejercicio[] = [];
    for (const c of codigos) {
      const clave = c.toUpperCase();
      if (clave === actualCodigo || vistos.has(clave)) continue;
      const found = porCodigo.get(clave);
      if (found && found.id !== actualId && found.archivado !== true) {
        vistos.add(clave);
        res.push(found);
      }
    }
    return res;
  };

  // 1. Coincidencia exacta bloque + zona_molestia
  if (bloqueNum && zonaOficial) {
    const reglaExacta = reglas.find(
      (r) =>
        r.bloque_num === bloqueNum &&
        normalizarBusqueda(r.zona_molestia) === normalizarBusqueda(zonaOficial),
    );
    if (reglaExacta) {
      return {
        sustitutos: resolverCodigos(reglaExacta.opciones_codigos),
        avisoBloque,
        reglaAplicada: {
          bloque_num: reglaExacta.bloque_num,
          bloque: reglaExacta.bloque,
          zona_molestia: reglaExacta.zona_molestia,
        },
        zonasDisponiblesBloque,
      };
    }
  }

  // 2. Si el bloque tiene reglas pero no llegó zona, o la zona pertenece a otro bloque:
  // buscar reglas de la misma zona en cualquier bloque o ejercicios seguros del mismo bloque
  if (bloqueNum && zonaOficial) {
    const segurosMismoBloque = params.catalogo
      .filter(
        (e) =>
          e.archivado !== true &&
          e.id !== actualId &&
          e.bloque_num === bloqueNum &&
          !ejercicioTieneMolestiaACuidar(e, zonaOficial),
      )
      .slice(0, 5);
    if (segurosMismoBloque.length > 0) {
      return {
        sustitutos: segurosMismoBloque,
        avisoBloque,
        reglaAplicada: null,
        zonasDisponiblesBloque,
      };
    }
  }

  if (zonaOficial) {
    const reglasZona = reglas.filter(
      (r) => normalizarBusqueda(r.zona_molestia) === normalizarBusqueda(zonaOficial),
    );
    if (reglasZona.length > 0) {
      const codigosUnicos = Array.from(new Set(reglasZona.flatMap((r) => r.opciones_codigos)));
      const primera = reglasZona[0]!;
      return {
        sustitutos: resolverCodigos(codigosUnicos).slice(0, 6),
        avisoBloque:
          avisoBloque ?? avisos.find((a) => a.bloque_num === primera.bloque_num)?.aviso ?? null,
        reglaAplicada: {
          bloque_num: primera.bloque_num,
          bloque: primera.bloque,
          zona_molestia: primera.zona_molestia,
        },
        zonasDisponiblesBloque,
      };
    }
  }

  // 3. Si hay bloque conocido sin zona seleccionada: ofrecer la primera regla del bloque
  if (bloqueNum) {
    const primeraReglaBloque = reglas.find((r) => r.bloque_num === bloqueNum);
    if (primeraReglaBloque) {
      return {
        sustitutos: resolverCodigos(primeraReglaBloque.opciones_codigos),
        avisoBloque,
        reglaAplicada: {
          bloque_num: primeraReglaBloque.bloque_num,
          bloque: primeraReglaBloque.bloque,
          zona_molestia: primeraReglaBloque.zona_molestia,
        },
        zonasDisponiblesBloque,
      };
    }
  }

  return {
    sustitutos: [],
    avisoBloque,
    reglaAplicada: null,
    zonasDisponiblesBloque,
  };
}
