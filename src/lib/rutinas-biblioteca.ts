import type {
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  EntrenadorStaff,
  PlanCompartido,
  PlanEntrenamiento,
} from "@/types/database.types";

export interface RutinasClasificadas {
  plantillas: PlanEntrenamiento[];
  deAlumnos: PlanEntrenamiento[];
  archivadas: PlanEntrenamiento[];
}

export interface PlantillasPorOrigen {
  misPlantillas: PlanEntrenamiento[];
  compartidasConmigo: PlanEntrenamiento[];
}

/**
 * Separa las plantillas en exactamente 2 vistas:
 * - "Mis plantillas": plantillas propias del entrenador (privadas por defecto).
 * - "Compartidas conmigo": plantillas ajenas donde el entrenador está tageado en `planes_compartidos`.
 * Sin vista pública global.
 */
export function separarPlantillasPorOrigen(
  plantillas: PlanEntrenamiento[],
  planesCompartidos: readonly PlanCompartido[] = [],
  currentUserId?: string | null,
  currentUserRol?: string | null,
): PlantillasPorOrigen {
  if (!currentUserId) {
    const idsCompartidas = new Set(planesCompartidos.map((pc) => pc.plan_id));
    return {
      misPlantillas: plantillas.filter((p) => !idsCompartidas.has(p.id)),
      compartidasConmigo: plantillas.filter((p) => idsCompartidas.has(p.id)),
    };
  }

  const compartidasConmigoIds = new Set(
    planesCompartidos
      .filter((pc) => pc.profesor_id === currentUserId)
      .map((pc) => pc.plan_id),
  );

  const misPlantillas: PlanEntrenamiento[] = [];
  const compartidasConmigo: PlanEntrenamiento[] = [];

  for (const plan of plantillas) {
    if (
      plan.profesor_id === currentUserId ||
      (plan.profesor_id === null && currentUserRol === "ADMIN")
    ) {
      misPlantillas.push(plan);
    } else if (compartidasConmigoIds.has(plan.id)) {
      compartidasConmigo.push(plan);
    }
  }

  return { misPlantillas, compartidasConmigo };
}

/** Devuelve los IDs de entrenadores con los que se compartió una plantilla propia. */
export function entrenadoresCompartidosDePlan(
  planId: string,
  planesCompartidos: readonly PlanCompartido[] = [],
): string[] {
  return planesCompartidos
    .filter((pc) => pc.plan_id === planId)
    .map((pc) => pc.profesor_id);
}

/** Lista entrenadores elegibles para compartir una plantilla (excluye al autor y al usuario actual). */
export function entrenadoresElegiblesParaCompartir(
  staff: readonly EntrenadorStaff[] = [],
  autorId?: string | null,
  currentUserId?: string | null,
): EntrenadorStaff[] {
  return staff
    .filter((e) => e.id !== autorId && e.id !== currentUserId)
    .sort((a, b) => a.nombre_completo.localeCompare(b.nombre_completo, "es"));
}

/** Resuelve el nombre del autor de una plantilla usando el listado mínimo de staff. */
export function nombreAutorPlantilla(
  plan: Pick<PlanEntrenamiento, "profesor_id">,
  staff: readonly EntrenadorStaff[] = [],
): string {
  if (!plan.profesor_id) return "Otro entrenador";
  return staff.find((s) => s.id === plan.profesor_id)?.nombre_completo ?? "Otro entrenador";
}

/** Determina si una plantilla es compartida por otro entrenador y debe abrirse en modo solo lectura. */
export function esPlantillaCompartidaSoloLectura(
  plan: Pick<PlanEntrenamiento, "id" | "alumno_id" | "profesor_id">,
  planesCompartidos: readonly PlanCompartido[] = [],
  currentUserId?: string | null,
): boolean {
  if (plan.alumno_id !== null) return false;
  if (!currentUserId) {
    return planesCompartidos.some((pc) => pc.plan_id === plan.id);
  }
  if (plan.profesor_id === currentUserId) return false;
  return planesCompartidos.some(
    (pc) => pc.plan_id === plan.id && pc.profesor_id === currentUserId,
  );
}

/** Sin `tipo` (datasets de respaldo) se deduce por la presencia de alumno. */
export function tipoDePlan(plan: PlanEntrenamiento): "PLANTILLA" | "DE_ALUMNO" {
  return plan.tipo ?? (plan.alumno_id ? "DE_ALUMNO" : "PLANTILLA");
}

/** Reparte los planes en las tres pestañas de la biblioteca. Un plan INACTIVO solo va a Archivadas. */
export function clasificarRutinas(planes: PlanEntrenamiento[]): RutinasClasificadas {
  const out: RutinasClasificadas = { plantillas: [], deAlumnos: [], archivadas: [] };
  for (const plan of planes) {
    if (plan.estado === "INACTIVO") out.archivadas.push(plan);
    else if (tipoDePlan(plan) === "PLANTILLA") out.plantillas.push(plan);
    else out.deAlumnos.push(plan);
  }
  return out;
}

/** "De alumnos" muestra lo vigente; los BORRADOR van aparte para que no se confundan con la ACTIVA. */
export function separarBorradores(deAlumnos: PlanEntrenamiento[]) {
  return {
    vigentes: deAlumnos.filter((p) => p.estado !== "BORRADOR"),
    borradores: deAlumnos.filter((p) => p.estado === "BORRADOR"),
  };
}

/** "X" → "X (copia)" → "X (copia 2)"…: nunca devuelve un nombre que ya exista (sin distinguir mayúsculas). */
export function nombreUnico(nombre: string, existentes: readonly string[]): string {
  const usados = new Set(existentes.map((n) => n.trim().toLowerCase()));
  const limpio = nombre.trim();
  if (!usados.has(limpio.toLowerCase())) return limpio;
  const base = limpio.replace(/ \(copia(?: \d+)?\)$/i, "");
  let candidato = `${base} (copia)`;
  for (let n = 2; usados.has(candidato.toLowerCase()); n++) candidato = `${base} (copia ${n})`;
  return candidato;
}

const FECHA = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "short", year: "numeric" });
export const formatFecha = (iso: string | null) => (iso ? FECHA.format(new Date(iso)) : "—");

export const TAGS_CATALOGO_RUTINAS = [
  "Fuerza",
  "Hipertrofia",
  "Rehabilitación",
  "Potencia",
  "Peso Corporal",
] as const;

export type TagCatalogoRutina = (typeof TAGS_CATALOGO_RUTINAS)[number];

export const TAGS_FILTRO_BIBLIOTECA = [
  "Todos",
  ...TAGS_CATALOGO_RUTINAS,
] as const;

export type TagFiltroBiblioteca = (typeof TAGS_FILTRO_BIBLIOTECA)[number];

/** Convierte un tag a slug ASCII limpio para testids y atributos (ej. 'Rehabilitación' -> 'rehabilitacion'). */
export function tagToSlug(tag: string): string {
  return tag
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, "-");
}

export interface TagStyleDefinition {
  className: string;
  dotColor: string;
}

export function getTagBadgeStyles(tag: string): TagStyleDefinition {
  switch (tag) {
    case "Fuerza":
      return {
        className:
          "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold",
        dotColor: "bg-amber-400",
      };
    case "Hipertrofia":
      return {
        className:
          "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 font-bold",
        dotColor: "bg-emerald-400",
      };
    case "Rehabilitación":
      return {
        className:
          "border-sky-500/40 bg-sky-500/15 text-sky-700 dark:text-sky-300 font-bold",
        dotColor: "bg-sky-400",
      };
    case "Potencia":
      return {
        className:
          "border-purple-500/40 bg-purple-500/15 text-purple-700 dark:text-purple-300 font-bold",
        dotColor: "bg-purple-400",
      };
    case "Peso Corporal":
      return {
        className:
          "border-slate-500/40 bg-slate-500/15 text-slate-700 dark:text-slate-300 font-bold",
        dotColor: "bg-slate-400",
      };
    default:
      return {
        className:
          "border-border/70 bg-secondary/80 text-foreground font-semibold",
        dotColor: "bg-primary",
      };
  }
}

export function getTagChipFilterStyles(tag: string, isSelected: boolean): string {
  if (!isSelected) {
    return "bg-background/80 text-muted-foreground border-border/80 hover:bg-secondary/60 hover:text-foreground";
  }
  switch (tag) {
    case "Todos":
      return "bg-primary text-primary-foreground border-primary font-bold shadow-xs";
    case "Fuerza":
      return "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-500 font-bold shadow-xs";
    case "Hipertrofia":
      return "bg-emerald-500/20 text-emerald-700 dark:text-emerald-400 border-emerald-500 font-bold shadow-xs";
    case "Rehabilitación":
      return "bg-sky-500/20 text-sky-700 dark:text-sky-300 border-sky-500 font-bold shadow-xs";
    case "Potencia":
      return "bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-500 font-bold shadow-xs";
    case "Peso Corporal":
      return "bg-slate-500/20 text-slate-700 dark:text-slate-300 border-slate-500 font-bold shadow-xs";
    default:
      return "bg-primary text-primary-foreground border-primary font-bold shadow-xs";
  }
}

/**
 * Filtra una lista de planes por tag semántico.
 * Si tag es "Todos", null o undefined, devuelve todos los planes.
 */
export function filtrarRutinasPorTag(
  planes: PlanEntrenamiento[],
  tag: string | null | undefined,
): PlanEntrenamiento[] {
  if (!tag || tag === "Todos") return planes;
  return planes.filter((p) => Array.isArray(p.tags) && p.tags.includes(tag));
}

/**
 * Filtra planes de entrenamiento combinando coincidencia por texto (nombre, comentarios o tags).
 */
export function filtrarRutinasPorBusqueda(
  planes: PlanEntrenamiento[],
  busqueda: string,
): PlanEntrenamiento[] {
  const query = busqueda.trim().toLowerCase();
  if (!query) return planes;
  return planes.filter((p) => {
    const nombreMatch = p.nombre.toLowerCase().includes(query);
    const comentariosMatch = p.comentarios ? p.comentarios.toLowerCase().includes(query) : false;
    const tagMatch = Array.isArray(p.tags) && p.tags.some((t) => t.toLowerCase().includes(query));
    return nombreMatch || comentariosMatch || tagMatch;
  });
}

/**
 * Filtro combinado reactivo por tag y texto.
 */
export function filtrarRutinas(
  planes: PlanEntrenamiento[],
  tag: string | null | undefined,
  busqueda: string = "",
): PlanEntrenamiento[] {
  const porTag = filtrarRutinasPorTag(planes, tag);
  return filtrarRutinasPorBusqueda(porTag, busqueda);
}

/**
 * Copia fielmente los tags de una plantilla origen hacia una rutina clonada o asignada.
 */
export function heredarTagsDePlantilla(
  plantilla: Partial<PlanEntrenamiento> | null | undefined,
  rutinaDestino?: Partial<PlanEntrenamiento> | null,
): string[] {
  if (!plantilla?.tags || !Array.isArray(plantilla.tags)) {
    return rutinaDestino?.tags && Array.isArray(rutinaDestino.tags) ? [...rutinaDestino.tags] : [];
  }
  return [...plantilla.tags];
}

/**
 * Normaliza una cadena para búsquedas insensibles a mayúsculas y diacríticos.
 */
export function normalizarTexto(texto?: string | null): string {
  if (!texto) return "";
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

/**
 * Grupos musculares oficiales / sugeridos para la barra de chips de la biblioteca de ejercicios.
 */
export const GRUPOS_MUSCULARES_CATALOGO = [
  "Todos",
  "Pecho",
  "Espalda",
  "Piernas",
  "Hombros",
  "Brazos",
  "Core",
] as const;

export type GrupoMuscularCatalogo = (typeof GRUPOS_MUSCULARES_CATALOGO)[number];

/**
 * Filtra la lista de ejercicios del catálogo maestro por grupo muscular (macro v1.2 o legado).
 * Si musculo es "Todos", null o undefined, devuelve todos los ejercicios.
 */
export function filtrarEjerciciosPorMusculo(
  ejercicios: Ejercicio[],
  musculo?: string | null,
): Ejercicio[] {
  if (!musculo || musculo === "Todos") return ejercicios;
  const mTarget = normalizarTexto(musculo);
  const legados: Record<string, string[]> = {
    piernas: ["piernas", "gluteos", "cuadriceps", "isquiosurales", "cadera y aductores", "gemelos y tobillo"],
    brazos: ["brazos", "biceps", "biceps y antebrazo", "antebrazo", "triceps"],
    biceps: ["biceps", "biceps y antebrazo"],
    "biceps y antebrazo": ["biceps y antebrazo", "biceps", "antebrazo", "antebrazos"],
  };
  const equivalentes = legados[mTarget];
  return ejercicios.filter((ej) => {
    const macro = (ej.grupo_muscular_macro || []).map(normalizarTexto).filter(Boolean);
    if (macro.length > 0) {
      return macro.some((m) => m === mTarget || (equivalentes?.includes(m) ?? false));
    }
    const principales = (ej.musculos_principales || []).map(normalizarTexto);
    const secundarios = (ej.musculos_secundarios || []).map(normalizarTexto);
    return (
      principales.some((m) => m.includes(mTarget) || mTarget.includes(m) || (equivalentes?.some((eq) => m.includes(eq)) ?? false)) ||
      secundarios.some((m) => m.includes(mTarget) || mTarget.includes(m))
    );
  });
}

/**
 * Filtra ejercicios por término de búsqueda en nombre, código, alias, músculos y comentarios.
 */
export function filtrarEjerciciosPorBusqueda(
  ejercicios: Ejercicio[],
  busqueda: string,
): Ejercicio[] {
  const query = normalizarTexto(busqueda);
  if (!query) return ejercicios;
  const palabras = query.split(/\s+/).filter(Boolean);
  return ejercicios.filter((ej) => {
    const texto = normalizarTexto(
      [
        ej.codigo ?? "",
        ej.nombre,
        ...(ej.alias_busqueda || []),
        ej.comentario ?? "",
        ...(ej.musculos_principales || []),
        ...(ej.musculos_secundarios || []),
        ...(ej.grupo_muscular_macro || []),
        ej.familia ?? "",
      ].join(" "),
    );
    return palabras.every((p) => texto.includes(p));
  });
}

/**
 * Filtro reactivo combinado para la biblioteca de ejercicios (excluye archivados,
 * filtra por músculo, búsqueda y, opcionalmente, solo ejercicios con barra libre — GOZS-873).
 */
export function filtrarEjercicios(
  ejercicios: Ejercicio[],
  musculo?: string | null,
  busqueda: string = "",
  soloBarra: boolean = false,
): Ejercicio[] {
  const activos = ejercicios.filter((ej) => ej.archivado !== true);
  const base = soloBarra ? activos.filter((ej) => ej.usa_barra === true) : activos;
  const porMusculo = filtrarEjerciciosPorMusculo(base, musculo);
  return filtrarEjerciciosPorBusqueda(porMusculo, busqueda);
}

/**
 * Extrae todos los grupos o etiquetas musculares únicos encontrados en el catálogo.
 */
export function obtenerGruposMuscularesUnicos(ejercicios: Ejercicio[]): string[] {
  const set = new Set<string>();
  for (const ej of ejercicios) {
    for (const m of ej.musculos_principales || []) {
      const limpio = m.trim();
      if (limpio) set.add(limpio);
    }
  }
  return ["Todos", ...Array.from(set).sort((a, b) => a.localeCompare(b))];
}



export interface RutinasYArbol {
  planes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
}

/**
 * OPT-07: aplica lo que devolvió `guardar_rutina_con_arbol` (o `copiar_dia_a_rutina`) sin releer nada:
 * la fila del plan, su árbol y los otros planes del alumno que la RPC tocó (la versión anterior que pasó a
 * INACTIVO). Ya no infiere el archivado: lo informa el servidor en `otrosPlanes`.
 */
export function fusionarRutinaGuardada(
  prev: RutinasYArbol,
  guardado: PlanEntrenamiento,
  arbol: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] },
  otrosPlanes: Pick<PlanEntrenamiento, "id" | "estado" | "fecha_fin" | "updated_at">[] = [],
): RutinasYArbol {
  const tocados = new Map(otrosPlanes.map((o) => [o.id, o]));
  const conOtros = tocados.size
    ? prev.planes.map((p) => {
        const o = tocados.get(p.id);
        return o ? { ...p, estado: o.estado, fecha_fin: o.fecha_fin, updated_at: o.updated_at } : p;
      })
    : prev.planes;
  // OPT-15 (GOZS-1667): la fila del guardado no trae conteos; salen del árbol que vino con ella, así la
  // tarjeta no depende de que ese árbol siga en memoria.
  const conConteos: PlanEntrenamiento = {
    ...guardado,
    dias_count: arbol.dias.length,
    ejercicios_count: arbol.ejerciciosEnRutina.length,
  };
  const existe = conOtros.some((p) => p.id === guardado.id);
  const planes = existe
    ? conOtros.map((p) => (p.id === guardado.id ? conConteos : p))
    : [conConteos, ...conOtros];

  const diasViejos = new Set(prev.dias.filter((d) => d.plan_id === guardado.id).map((d) => d.id));
  const dias = [...prev.dias.filter((d) => !diasViejos.has(d.id)), ...arbol.dias].sort((a, b) => a.orden - b.orden);
  const ejerciciosEnRutina = [
    ...prev.ejerciciosEnRutina.filter((e) => !diasViejos.has(e.dia_id)),
    ...arbol.ejerciciosEnRutina,
  ].sort((a, b) => a.orden - b.orden);
  return { planes, dias, ejerciciosEnRutina };
}

/**
 * GOZS-1658 (OPT-15): días y ejercicios de la tarjeta de un plan. Usa los conteos que trae
 * `vista_planes_rutinas`. Un plan que entró por otra vía (la fila de `guardar_rutina`, una
 * asignación, modo demo) no los trae: ahí se cuentan del árbol cargado en memoria.
 */
export function conteosDePlan(
  plan: PlanEntrenamiento,
  arbol: Pick<RutinasYArbol, "dias" | "ejerciciosEnRutina">,
): { dias: number; ejercicios: number } {
  if (typeof plan.dias_count === "number" && typeof plan.ejercicios_count === "number") {
    return { dias: plan.dias_count, ejercicios: plan.ejercicios_count };
  }
  const idsDias = new Set(arbol.dias.filter((d) => d.plan_id === plan.id).map((d) => d.id));
  return {
    dias: idsDias.size,
    ejercicios: arbol.ejerciciosEnRutina.filter((e) => idsDias.has(e.dia_id)).length,
  };
}
