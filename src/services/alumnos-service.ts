import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_INACTIVIDAD_SESION_MS } from "@/lib/athlete/sesion-vigencia";
import { esAlumno } from "@/lib/es-alumno";
import { supabase } from "@/lib/supabase/client";
import type {
  AlumnoActividad,
  Cobro,
  Contratacion,
  Database,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  EntrenadorStaff,
  MotivoCambioDia,
  Perfil,
  PlanCompartido,
  PlanEntrenamiento,
  PlanMembresia,
  RegistroSerie,
  RegistroSesion,
} from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

export interface LiveSupabaseDataset {
  alumnos: Perfil[];
  planes: PlanEntrenamiento[];
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejercicios: Ejercicio[];
  alumnoActividades?: AlumnoActividad[];
  contrataciones?: Contratacion[];
  planesMembresia?: PlanMembresia[];
  cobros?: Cobro[];
  /** Fuente única de "alumno al día": vista v_estado_alumno (contrataciones + cobros). */
  estadosAlumno?: EstadoAlumno[];
  /** Identidad del usuario autenticado (para distinguir plantillas propias vs compartidas). */
  currentUserId?: string | null;
  currentUserRol?: string | null;
  /**
   * GOZS-1412: el usuario ve montos (ADMIN, o ENTRENADOR con permiso del perfil). Lo decide la base
   * (`tiene_acceso_financiero`); sin permiso los montos ni siquiera llegan.
   */
  accesoFinanciero?: boolean;
  /** Tags de plantillas compartidas visibles por RLS (propias compartidas + compartidas conmigo). */
  planesCompartidos?: PlanCompartido[];
  /** Listado mínimo de staff (id, nombre_completo) desde RPC listar_entrenadores_staff. */
  entrenadoresStaff?: EntrenadorStaff[];
  /** Error al leer el catálogo public.ejercicios (null si cargó bien); distingue fallo de catálogo vacío. */
  ejerciciosError?: string | null;
  /** Error al leer public.perfiles o excepción de conexión (null si cargó bien); distingue fallo de base vacía. */
  datasetError?: string | null;
  /** Error al leer public.planes_entrenamiento (null si cargó bien); distingue fallo de biblioteca vacía. */
  planesError?: string | null;
  /**
   * GOZS-1276: true si el SSR omitió el árbol días → ejercicios (`incluirArbolRutinas: false`);
   * `dias` y `ejerciciosEnRutina` llegan vacíos y el cliente los pide con `fetchArbolRutinas`.
   */
  arbolRutinasPendiente?: boolean;
  /**
   * true si el dataset vino sin el catálogo (`incluirCatalogo: false`): `ejercicios` llega vacío y
   * el navegador lo completa aparte (`cargarCatalogoEjercicios`), sin que viaje en cada documento.
   */
  catalogoPendiente?: boolean;
}

export type EstadoAlumno = Database["public"]["Views"]["v_estado_alumno"]["Row"];

const PERFILES_DATASET_COLUMNS =
  "id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, profesor_apoyo_id, apoyo_acceso_financiero, acceso_financiero, fecha_baja, created_at, updated_at, telefono, fecha_vencimiento_cuota, ultimo_entreno_at, estado_cuenta, nivel_vista_alumno, peso_corporal_kg, sexo, nombre_preferido, cuestionario_requerido, tambien_entrena";

const PLANES_DATASET_COLUMNS =
  "id, profesor_id, alumno_id, nombre, estado, comentarios, created_at, updated_at, fecha_inicio, fecha_fin, tipo, etiqueta, plan_origen_id, tags";

const DIAS_RUTINA_DATASET_COLUMNS = "id, plan_id, nombre, orden";

const EJERCICIOS_EN_RUTINA_DATASET_COLUMNS =
  "id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, descanso_max_segundos, rpe_objetivo, notas, es_superserie, grupo_superserie, tempo, force_rpe_required, tempo_activo, tipo_serie, tipo_medicion, tiempo_objetivo_segundos, es_unilateral";

const DIAS_CON_EJERCICIOS_SELECT = `${DIAS_RUTINA_DATASET_COLUMNS}, ejercicios_en_rutina(${EJERCICIOS_EN_RUTINA_DATASET_COLUMNS})`;

const ARBOL_RUTINAS_SELECT = `dias_rutina(${DIAS_CON_EJERCICIOS_SELECT})`;

type DiaConEjercicios = DiaRutina & { ejercicios_en_rutina?: EjercicioEnRutina[] | null };

/** Aplana días anidados (con sus ejercicios) a las dos listas del dataset, ordenadas por `orden`. */
function aplanarArbolRutinas(diasAnidados: DiaConEjercicios[]): {
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
} {
  const dias: DiaRutina[] = [];
  const ejerciciosEnRutina: EjercicioEnRutina[] = [];
  for (const { ejercicios_en_rutina, ...dia } of diasAnidados) {
    dias.push(dia as DiaRutina);
    ejerciciosEnRutina.push(...(ejercicios_en_rutina ?? []));
  }
  dias.sort((a, b) => a.orden - b.orden);
  ejerciciosEnRutina.sort((a, b) => a.orden - b.orden);
  return { dias, ejerciciosEnRutina };
}

const EJERCICIOS_DATASET_COLUMNS =
  "id, codigo, archivado, nombre, comentario, url_video, url_video_2, estado_video, creado_por, bloque_num, bloque, patron_movimiento, familia, material, equipamiento_tags, lateralidad, apoyo_agarre_posicion, nivel, tipo_contraccion, enfoque, alto_rendimiento, musculos_principales, musculos_secundarios, grupo_muscular_macro, que_cambia, tipo_registro, genera_pr, cuidar_molestia, alias_busqueda, regresiones_codigos, progresiones_codigos, usa_barra";

const PAGE_SIZE_EJERCICIOS = 1000;

/**
 * Lee el catálogo completo de ejercicios respetando el límite de 1000 filas de PostgREST.
 * En catálogos <= 999 filas hace exactamente 1 consulta; si alcanza 1000 y el cliente
 * soporta `.range()`, pagina el resto sin romper mocks livianos en tests.
 */
async function fetchTodosLosEjercicios(
  client: SupabaseClient<Database>,
): Promise<{ data: Ejercicio[] | null; error: unknown }> {
  const firstRes = await client
    .from("ejercicios")
    .select(EJERCICIOS_DATASET_COLUMNS)
    .order("nombre", { ascending: true });

  if (firstRes?.error || !Array.isArray(firstRes?.data)) {
    return {
      data: (firstRes?.data as Ejercicio[] | null) ?? null,
      error: firstRes?.error ?? null,
    };
  }

  const acumulado = [...(firstRes.data as Ejercicio[])];
  if (acumulado.length < PAGE_SIZE_EJERCICIOS) {
    return { data: acumulado, error: null };
  }

  let offset = acumulado.length;
  while (true) {
    const q = client
      .from("ejercicios")
      .select(EJERCICIOS_DATASET_COLUMNS)
      .order("nombre", { ascending: true }) as any;
    if (typeof q?.range !== "function") break;
    const pageRes = await q.range(offset, offset + PAGE_SIZE_EJERCICIOS - 1);
    if (pageRes?.error || !Array.isArray(pageRes?.data) || pageRes.data.length === 0) break;
    acumulado.push(...(pageRes.data as Ejercicio[]));
    if (pageRes.data.length < PAGE_SIZE_EJERCICIOS) break;
    offset += pageRes.data.length;
  }

  return { data: acumulado, error: null };
}

/**
 * Lee las reglas de sustitutos por molestia (58) y avisos por bloque (11) desde Supabase.
 * Si la tabla aún no responde o está mockeada vacía, devuelve null para usar el catálogo v1.2 local.
 */
export async function fetchSustitutosYAvisosMolestia(
  client: SupabaseClient<Database> = supabase,
): Promise<{
  reglas: Array<{ bloque_num: number; bloque: string; zona_molestia: string; opciones_codigos: string[] }>;
  avisos: Array<{ bloque_num: number; bloque: string; aviso: string }>;
} | null> {
  try {
    const [reglasRes, avisosRes] = await Promise.all([
      client
        .from("ejercicios_sustitutos_molestia")
        .select("bloque_num, bloque, zona_molestia, opciones_codigos")
        .order("bloque_num", { ascending: true }),
      client
        .from("ejercicios_avisos_bloque")
        .select("bloque_num, bloque, aviso")
        .order("bloque_num", { ascending: true }),
    ]);
    if (reglasRes?.error || avisosRes?.error) return null;
    return {
      reglas: Array.isArray(reglasRes?.data) ? (reglasRes.data as any[]) : [],
      avisos: Array.isArray(avisosRes?.data) ? (avisosRes.data as any[]) : [],
    };
  } catch {
    return null;
  }
}

const ALUMNO_ACTIVIDADES_DATASET_COLUMNS =
  "id, alumno_id, actividad, veces_por_semana, pase_libre";

const CONTRATACIONES_DATASET_COLUMNS =
  "id, alumno_id, tipo_servicio, estado, dia_vencimiento, fecha_inicio, fecha_fin, plan_membresia_id, actividad, precio_pactado";

const PLANES_MEMBRESIA_DATASET_COLUMNS =
  "id, nombre, limite_semanal, cantidad_actividades, duracion_meses, precio, activo, notas";

const ESTADO_ALUMNO_DATASET_COLUMNS =
  "alumno_id, estado, al_dia, fecha_vencimiento, cobros_vencidos";

const COBROS_DATASET_COLUMNS =
  "id, contratacion_id, alumno_id, monto, fecha_vencimiento, estado, concepto, notas";

const PLANES_COMPARTIDOS_DATASET_COLUMNS =
  "id, plan_id, profesor_id, compartido_por, created_at";

function emptyDataset(): LiveSupabaseDataset {
  return {
    alumnos: [],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    alumnoActividades: [],
    contrataciones: [],
    planesMembresia: [],
    cobros: [],
    currentUserId: null,
    currentUserRol: null,
    planesCompartidos: [],
    entrenadoresStaff: [],
  };
}

export interface FetchDatasetAuthOptions {
  userId?: string | null;
  userRol?: string | null;
}

export interface FetchLiveDatasetOptions extends FetchDatasetAuthOptions {
  /** GOZS-1276: false omite `dias_rutina` / `ejercicios_en_rutina` (Inicio y Dashboard). Por defecto true. */
  incluirArbolRutinas?: boolean;
  /**
   * false omite el catálogo `ejercicios` (más de 800 filas): el layout de Studio y las recargas
   * que no lo usan. El resultado lleva `catalogoPendiente`. Por defecto true.
   */
  incluirCatalogo?: boolean;
}

export interface AgendaAlumnosDataset {
  alumnos: Perfil[];
  datasetError: string | null;
}

export interface RankingInitialDataset {
  alumnos: Perfil[];
  ejercicios: Ejercicio[];
  datasetError: string | null;
  ejerciciosError: string | null;
}

function normalizeRolOption(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : null;
}

async function resolveAuthScope(
  client: SupabaseClient<Database>,
  options?: FetchDatasetAuthOptions,
): Promise<{ currentUserId: string | null; currentUserRol: string | null }> {
  let currentUserId: string | null =
    options?.userId !== undefined ? (options.userId ?? null) : null;
  let currentUserRol: string | null =
    options?.userRol !== undefined ? normalizeRolOption(options.userRol) : null;

  if (options?.userId === undefined && typeof client.auth?.getUser === "function") {
    const authRes = await client.auth.getUser();
    currentUserId = authRes?.data?.user?.id ?? null;
  }

  if (options?.userRol === undefined && currentUserId) {
    const perfilPropioQuery = client.from("perfiles").select("id, rol");
    const perfilPropioEq =
      typeof (perfilPropioQuery as any).eq === "function"
        ? (perfilPropioQuery as any).eq("id", currentUserId)
        : null;
    const perfilPropioRes =
      perfilPropioEq && typeof perfilPropioEq.maybeSingle === "function"
        ? await perfilPropioEq.maybeSingle()
        : null;
    currentUserRol = normalizeRolOption(
      (perfilPropioRes?.data as { rol?: string } | null)?.rol,
    );
  }

  return { currentUserId, currentUserRol };
}

async function queryAlumnosPerfiles(
  client: SupabaseClient<Database>,
  currentUserId: string | null,
  currentUserRol: string | null,
): Promise<{ data: unknown; error: { message?: string } | null }> {
  const perfilesQuery = client.from("perfiles").select(PERFILES_DATASET_COLUMNS);

  if (currentUserRol === "ALUMNO" && currentUserId && typeof (perfilesQuery as any).eq === "function") {
    return (perfilesQuery as any)
      .eq("id", currentUserId)
      .order("nombre_completo", { ascending: true });
  }
  if (currentUserRol === "ENTRENADOR" && currentUserId) {
    let res: { data: unknown; error: { message?: string } | null };
    if (typeof (perfilesQuery as any).or === "function") {
      res = await (perfilesQuery as any)
        .or(`profesor_asignado_id.eq.${currentUserId},profesor_apoyo_id.eq.${currentUserId}`)
        .order("nombre_completo", { ascending: true });
    } else if (typeof (perfilesQuery as any).eq === "function") {
      res = await (perfilesQuery as any)
        .eq("profesor_asignado_id", currentUserId)
        .order("nombre_completo", { ascending: true });
    } else {
      res = await (perfilesQuery as any).order("nombre_completo", { ascending: true });
    }
    if (!res.error && Array.isArray(res.data)) {
      return { ...res, data: (res.data as Perfil[]).filter(esAlumno) };
    }
    return res;
  }
  if (typeof (perfilesQuery as any).or === "function") {
    return (perfilesQuery as any)
      .or("rol.eq.ALUMNO,tambien_entrena.eq.true")
      .order("nombre_completo", { ascending: true });
  }
  return (perfilesQuery as any)
    .eq("rol", "ALUMNO")
    .order("nombre_completo", { ascending: true });
}

/**
 * Carga liviana para `/studio/agenda`: consulta únicamente `perfiles` de alumnos
 * respetando RLS y el mismo scoping por rol (`ENTRENADOR`/`ADMIN`) sin disparar
 * las otras 12 consultas del dataset completo.
 */
export async function fetchAlumnosParaAgenda(
  client: SupabaseClient<Database> = supabase,
  options?: FetchDatasetAuthOptions,
): Promise<AgendaAlumnosDataset> {
  try {
    const { currentUserId, currentUserRol } = await resolveAuthScope(client, options);
    const alumnosRes = await queryAlumnosPerfiles(client, currentUserId, currentUserRol);

    if (alumnosRes.error) {
      console.warn("Aviso cargando alumnos para agenda:", alumnosRes.error.message);
      return {
        alumnos: [],
        datasetError: "No se pudieron cargar los alumnos.",
      };
    }

    return {
      alumnos: (alumnosRes.data as Perfil[]) || [],
      datasetError: null,
    };
  } catch (err: any) {
    console.warn("Excepción al cargar alumnos para agenda:", err?.message || err);
    return {
      alumnos: [],
      datasetError: "No se pudieron cargar los alumnos: error de conexión.",
    };
  }
}

/**
 * Carga liviana para `/studio/ranking-funcional`: consulta únicamente `perfiles`
 * de alumnos + catálogo `ejercicios` en paralelo, evitando las otras 11 consultas
 * innecesarias del dataset completo.
 */
export async function fetchAlumnosYEjerciciosParaRanking(
  client: SupabaseClient<Database> = supabase,
  options?: FetchDatasetAuthOptions,
): Promise<RankingInitialDataset> {
  try {
    const { currentUserId, currentUserRol } = await resolveAuthScope(client, options);
    const [alumnosRes, ejerciciosRes] = await Promise.all([
      queryAlumnosPerfiles(client, currentUserId, currentUserRol),
      fetchTodosLosEjercicios(client),
    ]);

    const alumnosFallo = alumnosRes?.error as { code?: string; message?: string } | null | undefined;
    if (alumnosFallo) {
      console.warn("Aviso cargando alumnos para ranking:", alumnosFallo.message ?? "");
    }

    const ejerciciosFallo = ejerciciosRes?.error as { code?: string; message?: string } | null | undefined;
    if (ejerciciosFallo) {
      console.warn("Aviso cargando ejercicios para ranking:", ejerciciosFallo.code ?? "", ejerciciosFallo.message ?? "");
    }

    return {
      alumnos: alumnosFallo ? [] : ((alumnosRes.data as Perfil[]) || []),
      ejercicios: ejerciciosFallo ? [] : ((ejerciciosRes.data as Ejercicio[]) || []),
      datasetError: alumnosFallo ? "No se pudieron cargar los alumnos." : null,
      ejerciciosError: ejerciciosFallo ? "No se pudo cargar la biblioteca de ejercicios." : null,
    };
  } catch (err: any) {
    console.warn("Excepción al cargar alumnos y ejercicios para ranking:", err?.message || err);
    return {
      alumnos: [],
      ejercicios: [],
      datasetError: "No se pudieron cargar los alumnos: error de conexión.",
      ejerciciosError: "No se pudo cargar la biblioteca de ejercicios: error de conexión.",
    };
  }
}

/** Respuesta de `obtener_dataset_studio` (GOZS-1407) y del bloque `dataset` de `bootstrap_studio` (GOZS-1538). */
export interface DatasetStudioRpc {
  rol: string | null;
  acceso_financiero?: boolean | null;
  alumnos: Perfil[];
  planes: PlanEntrenamiento[];
  alumno_actividades: AlumnoActividad[];
  contrataciones: Contratacion[];
  planes_membresia: PlanMembresia[];
  cobros: Cobro[];
  estados_alumno: EstadoAlumno[];
  planes_compartidos: PlanCompartido[];
  entrenadores_staff: EntrenadorStaff[];
}

/**
 * Transforma el bloque JSONB crudo de `obtener_dataset_studio` / `bootstrap_studio.dataset`
 * al contrato camelCase de `LiveSupabaseDataset`. Compartido por el arranque SSR (`bootstrap_studio`)
 * y por las recargas desde cliente (`obtener_dataset_studio`).
 */
export function mapearDatasetStudioRpc(
  d: DatasetStudioRpc | null | undefined,
  options?: {
    currentUserId?: string | null;
    currentUserRol?: string | null;
    ejercicios?: Ejercicio[];
    ejerciciosError?: string | null;
    incluirCatalogo?: boolean;
  },
): LiveSupabaseDataset {
  const incluirCatalogo = options?.incluirCatalogo !== false;
  const sinCatalogo = incluirCatalogo ? {} : { catalogoPendiente: true, ejerciciosError: null };
  if (!d || !Array.isArray(d.alumnos)) {
    return {
      ...emptyDataset(),
      datasetError: "No se pudieron cargar los alumnos.",
      planesError: "No se pudieron cargar las rutinas.",
      ...sinCatalogo,
    };
  }

  return {
    alumnos: d.alumnos,
    planes: d.planes ?? [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: incluirCatalogo ? (options?.ejercicios ?? []) : [],
    ejerciciosError: incluirCatalogo ? (options?.ejerciciosError ?? null) : null,
    datasetError: null,
    planesError: null,
    arbolRutinasPendiente: true,
    alumnoActividades: d.alumno_actividades ?? [],
    contrataciones: d.contrataciones ?? [],
    planesMembresia: d.planes_membresia ?? [],
    cobros: d.cobros ?? [],
    estadosAlumno: d.estados_alumno ?? [],
    currentUserId: options?.currentUserId ?? null,
    currentUserRol:
      options?.currentUserRol !== undefined
        ? normalizeRolOption(options.currentUserRol)
        : normalizeRolOption(d.rol),
    accesoFinanciero: d.acceso_financiero === true,
    planesCompartidos: d.planes_compartidos ?? [],
    entrenadoresStaff: d.entrenadores_staff ?? [],
    ...sinCatalogo,
  };
}

/**
 * GOZS-1407: dataset del layout (sin árbol de rutinas) en 1 viaje con `obtener_dataset_studio`
 * (SECURITY INVOKER: RLS decide qué filas vuelven). El rol lo resuelve la RPC si el caller no lo
 * pasó, sin la lectura previa de `perfiles.rol`. null si la RPC todavía no está desplegada
 * (PGRST202): quien llama sigue con las lecturas sueltas.
 */
async function fetchDatasetStudioRpc(
  client: SupabaseClient<Database>,
  options: FetchLiveDatasetOptions | undefined,
  incluirCatalogo: boolean,
): Promise<LiveSupabaseDataset | null> {
  const userIdPromise: Promise<string | null> =
    options?.userId !== undefined || typeof client.auth?.getUser !== "function"
      ? Promise.resolve(options?.userId ?? null)
      : client.auth.getUser().then((r) => r?.data?.user?.id ?? null);
  const ejerciciosPromise: Promise<{ data: Ejercicio[] | null; error: unknown }> = incluirCatalogo
    ? fetchTodosLosEjercicios(client).catch(() => ({ data: [], error: { message: "error de conexión" } }))
    : Promise.resolve({ data: [], error: null });
  const [currentUserId, rpcRes, ejerciciosRes] = await Promise.all([
    userIdPromise,
    client.rpc("obtener_dataset_studio"),
    ejerciciosPromise,
  ]);

  const rpcError = rpcRes.error as { code?: string; message?: string } | null;
  if (rpcError?.code === "PGRST202") return null;
  const d = rpcRes.data as unknown as DatasetStudioRpc | null;
  if (rpcError || !d || !Array.isArray(d.alumnos)) {
    console.warn("Aviso cargando el dataset de Studio (sin datos de respaldo):", rpcError?.message ?? "");
    return mapearDatasetStudioRpc(null, { incluirCatalogo });
  }

  const ejerciciosFallo = ejerciciosRes.error as { code?: string; message?: string } | null;
  if (ejerciciosFallo) {
    console.warn("Aviso cargando catálogo de ejercicios de Supabase:", ejerciciosFallo.code ?? "", ejerciciosFallo.message ?? "");
  }

  return mapearDatasetStudioRpc(d, {
    currentUserId,
    currentUserRol: options?.userRol !== undefined ? options.userRol : undefined,
    ejercicios: ejerciciosFallo ? [] : ejerciciosRes.data ?? [],
    ejerciciosError: ejerciciosFallo ? "No se pudo cargar la biblioteca de ejercicios." : null,
    incluirCatalogo,
  });
}

/**
 * Carga el dataset en vivo desde Supabase seleccionando solo columnas usadas
 * y filtrando por el coach/alumno autenticado y los IDs relacionados.
 * Acepta un cliente explícito: desde un Server Component se pasa el cliente de servidor
 * autenticado (`@/lib/supabase/server`) para que PostgREST reciba el JWT del entrenador y
 * aplique RLS (solo sus alumnos). En el navegador usa por defecto el cliente con sesión por cookies.
 * Si el caller SSR ya resolvió `userId`/`userRol`, pasarlos en `options` evita repetir
 * `auth.getUser()` y la consulta previa a `perfiles.rol`.
 */
export async function fetchLiveDatasetFromSupabase(
  client: SupabaseClient<Database> = supabase,
  options?: FetchLiveDatasetOptions,
): Promise<LiveSupabaseDataset> {
  const incluirArbol = options?.incluirArbolRutinas !== false;
  const incluirCatalogo = options?.incluirCatalogo !== false;
  // Sin catálogo pedido no hay error de catálogo que informar: lo intenta el navegador.
  const sinCatalogo = incluirCatalogo ? {} : { catalogoPendiente: true, ejerciciosError: null };
  try {
    // GOZS-1407: el dataset del layout (sin árbol) sale en 1 viaje. null = RPC no desplegada.
    if (!incluirArbol && options?.userId !== null && typeof (client as any).rpc === "function") {
      const desdeRpc = await fetchDatasetStudioRpc(client, options, incluirCatalogo);
      if (desdeRpc) return { ...desdeRpc, ...sinCatalogo };
    }

    const { currentUserId, currentUserRol } = await resolveAuthScope(client, options);

    // Lecturas independientes de `alumnoIds` salen en paralelo con `perfiles` (Tanda 1) en lugar
    // de esperar a que termine la consulta de alumnos.
    const safePromise = <T,>(fn: () => Promise<T>, fallback: T): Promise<T> =>
      Promise.resolve().then(fn).catch(() => fallback);

    const planesMembresiaPromise = safePromise<{ data: unknown; error: unknown }>(
      () =>
        Promise.resolve(
          client
            .from("planes_membresia")
            .select(PLANES_MEMBRESIA_DATASET_COLUMNS)
            .order("precio", { ascending: true }),
        ),
      { data: [], error: null },
    );

    const planesCompartidosPromise: Promise<{ data: unknown; error: unknown }> =
      currentUserRol === "ALUMNO"
        ? Promise.resolve({ data: [], error: null })
        : safePromise(
            () =>
              Promise.resolve(
                (client as any)
                  .from("planes_compartidos")
                  .select(PLANES_COMPARTIDOS_DATASET_COLUMNS)
                  .order("created_at", { ascending: false }),
              ),
            { data: [], error: null },
          );

    const staffPromise: Promise<{ data: unknown; error: unknown }> =
      currentUserRol === "ALUMNO" || typeof (client as any).rpc !== "function"
        ? Promise.resolve({ data: [], error: null })
        : safePromise(
            () => Promise.resolve((client as any).rpc("listar_entrenadores_staff")),
            { data: [], error: null },
          );

    const ejerciciosPromise: Promise<{ data: Ejercicio[] | null; error: unknown }> = incluirCatalogo
      ? safePromise(
          () => fetchTodosLosEjercicios(client),
          { data: [] as Ejercicio[], error: { message: "error de conexión" } as unknown },
        )
      : Promise.resolve({ data: [] as Ejercicio[], error: null as unknown });

    const alumnosRes = await queryAlumnosPerfiles(client, currentUserId, currentUserRol);

    if (alumnosRes.error) {
      console.warn("Aviso cargando alumnos de Supabase (sin datos de respaldo):", alumnosRes.error.message);
      return {
        ...emptyDataset(),
        datasetError: "No se pudieron cargar los alumnos.",
        planesError: "No se pudieron cargar las rutinas.",
        ...sinCatalogo,
      };
    }

    const alumnos = (alumnosRes.data as Perfil[]) || [];
    const alumnoIds = alumnos
      .map((a) => a.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0);

    // GOZS-1256: días y ejercicios en rutina anidados en la lectura de planes (antes 2 tandas más en fila).
    // GOZS-1276: Inicio y Dashboard no usan el árbol en el render inicial; lo piden después (fetchArbolRutinas).
    const planesQuery = client
      .from("planes_entrenamiento")
      .select(incluirArbol ? `${PLANES_DATASET_COLUMNS}, ${ARBOL_RUTINAS_SELECT}` : PLANES_DATASET_COLUMNS);
    let planesPromise: Promise<{ data: unknown; error: unknown }>;
    if (currentUserRol === "ALUMNO" && currentUserId && typeof (planesQuery as any).eq === "function") {
      planesPromise = (planesQuery as any)
        .eq("alumno_id", currentUserId)
        .order("created_at", { ascending: false });
    } else if (typeof (planesQuery as any).or === "function") {
      const scopeParts = ["alumno_id.is.null"];
      if (currentUserId) scopeParts.push(`profesor_id.eq.${currentUserId}`);
      if (alumnoIds.length > 0) scopeParts.push(`alumno_id.in.(${alumnoIds.join(",")})`);
      planesPromise = (planesQuery as any)
        .or(scopeParts.join(","))
        .order("created_at", { ascending: false });
    } else {
      planesPromise = (planesQuery as any).order("created_at", { ascending: false });
    }

    const scopedByAlumnos = (
      table: "alumno_actividades" | "contrataciones" | "cobros" | "v_estado_alumno",
      columns: string,
      orderColumn: string,
      ascending: boolean,
    ): Promise<{ data: unknown; error: unknown }> => {
      if (alumnoIds.length === 0 && currentUserId) {
        return Promise.resolve({ data: [], error: null });
      }
      const query = (client as any).from(table).select(columns);
      if (alumnoIds.length > 0 && typeof (query as any).in === "function") {
        return (query as any).in("alumno_id", alumnoIds).order(orderColumn, { ascending });
      }
      return (query as any).order(orderColumn, { ascending });
    };

    const [
      planesRes,
      ejerciciosRes,
      alumnoActividadesRes,
      contratacionesRes,
      planesMembresiaRes,
      cobrosRes,
      estadosAlumnoRes,
      planesCompartidosRes,
      staffRes,
    ] = await Promise.all([
      planesPromise,
      ejerciciosPromise,
      scopedByAlumnos("alumno_actividades", ALUMNO_ACTIVIDADES_DATASET_COLUMNS, "created_at", true),
      scopedByAlumnos("contrataciones", CONTRATACIONES_DATASET_COLUMNS, "created_at", false),
      planesMembresiaPromise,
      scopedByAlumnos("cobros", COBROS_DATASET_COLUMNS, "fecha_vencimiento", false),
      scopedByAlumnos("v_estado_alumno", ESTADO_ALUMNO_DATASET_COLUMNS, "alumno_id", true),
      planesCompartidosPromise,
      staffPromise,
    ]);

    const planesFallo = planesRes?.error as { code?: string; message?: string } | null | undefined;
    if (planesFallo) {
      console.warn("Aviso cargando rutinas de Supabase:", planesFallo.code ?? "", planesFallo.message ?? "");
    }
    type PlanAnidado = PlanEntrenamiento & { dias_rutina?: DiaConEjercicios[] | null };
    const planesAnidados = planesFallo ? [] : (planesRes.data as PlanAnidado[]) || [];
    const planes: PlanEntrenamiento[] = [];
    const diasAnidados: DiaConEjercicios[] = [];
    for (const { dias_rutina, ...plan } of planesAnidados) {
      planes.push(plan as PlanEntrenamiento);
      diasAnidados.push(...(dias_rutina ?? []));
    }
    const { dias, ejerciciosEnRutina } = aplanarArbolRutinas(diasAnidados);

    const ejerciciosFallo = ejerciciosRes?.error as { code?: string; message?: string } | null | undefined;
    if (ejerciciosFallo) {
      console.warn("Aviso cargando catálogo de ejercicios de Supabase:", ejerciciosFallo.code ?? "", ejerciciosFallo.message ?? "");
    }

    return {
      alumnos,
      planes,
      dias,
      ejerciciosEnRutina,
      ejercicios: ejerciciosFallo ? [] : (ejerciciosRes.data as Ejercicio[]) || [],
      ejerciciosError: ejerciciosFallo ? "No se pudo cargar la biblioteca de ejercicios." : null,
      datasetError: null,
      planesError: planesFallo ? "No se pudieron cargar las rutinas." : null,
      ...(incluirArbol ? {} : { arbolRutinasPendiente: true }),
      ...sinCatalogo,
      alumnoActividades: !alumnoActividadesRes?.error
        ? ((alumnoActividadesRes?.data as AlumnoActividad[]) || [])
        : [],
      contrataciones: !contratacionesRes?.error
        ? ((contratacionesRes?.data as Contratacion[]) || [])
        : [],
      planesMembresia: !planesMembresiaRes?.error
        ? ((planesMembresiaRes?.data as PlanMembresia[]) || [])
        : [],
      cobros: !cobrosRes?.error ? ((cobrosRes?.data as Cobro[]) || []) : [],
      estadosAlumno:
        !estadosAlumnoRes?.error && Array.isArray(estadosAlumnoRes?.data)
          ? (estadosAlumnoRes.data as EstadoAlumno[])
          : undefined,
      currentUserId,
      currentUserRol,
      // Lecturas sueltas (RPC sin desplegar): solo el ADMIN se da por habilitado; lo demás se enmascara.
      accesoFinanciero: currentUserRol === "ADMIN",
      planesCompartidos:
        !planesCompartidosRes?.error && Array.isArray(planesCompartidosRes?.data)
          ? (planesCompartidosRes.data as PlanCompartido[])
          : [],
      entrenadoresStaff:
        !staffRes?.error && Array.isArray(staffRes?.data)
          ? (staffRes.data as EntrenadorStaff[])
          : [],
    };
  } catch (err: any) {
    console.warn("Excepción al conectar con Supabase (sin datos de respaldo):", err?.message || err);
    return {
      ...emptyDataset(),
      ejerciciosError: "No se pudo cargar la biblioteca de ejercicios: error de conexión.",
      datasetError: "No se pudieron cargar los alumnos: error de conexión.",
      planesError: "No se pudieron cargar las rutinas: error de conexión.",
      ...sinCatalogo,
    };
  }
}

/**
 * Relee v_estado_alumno (GOZS-694) tras una mutación de contrataciones o cobros.
 * undefined si la lectura falla: quien llama conserva el estado previo.
 */
export async function fetchEstadosAlumno(
  client: SupabaseClient<Database> = supabase,
): Promise<EstadoAlumno[] | undefined> {
  try {
    const { data, error } = await client.from("v_estado_alumno").select(ESTADO_ALUMNO_DATASET_COLUMNS);
    return !error && Array.isArray(data) ? (data as EstadoAlumno[]) : undefined;
  } catch {
    return undefined;
  }
}

const ERROR_CATALOGO = "No se pudo cargar la biblioteca de ejercicios.";

/** Catálogo completo de ejercicios, leído aparte del dataset (lo pide el navegador una vez). */
export async function fetchCatalogoEjercicios(
  client: SupabaseClient<Database> = supabase,
): Promise<{ ejercicios: Ejercicio[]; error: string | null }> {
  try {
    const res = await fetchTodosLosEjercicios(client);
    if (res.error || !Array.isArray(res.data)) return { ejercicios: [], error: ERROR_CATALOGO };
    return { ejercicios: res.data, error: null };
  } catch {
    return { ejercicios: [], error: `${ERROR_CATALOGO.slice(0, -1)}: error de conexión.` };
  }
}

/**
 * Versión del catálogo visible para el usuario: cantidad de ejercicios y última modificación
 * (`updated_at` lo mantiene un trigger), más las columnas que lee la app. Es una lectura de una
 * fila: sirve para saber si una copia guardada del catálogo sigue vigente. null si no se pudo leer.
 */
export async function fetchVersionCatalogoEjercicios(
  client: SupabaseClient<Database> = supabase,
): Promise<string | null> {
  try {
    const { data, count, error } = await client
      .from("ejercicios")
      .select("updated_at", { count: "exact" })
      .order("updated_at", { ascending: false })
      .limit(1);
    if (error || typeof count !== "number") return null;
    const ultima = (data as Array<{ updated_at?: string | null }> | null)?.[0]?.updated_at ?? "";
    return `${EJERCICIOS_DATASET_COLUMNS.length}:${count}:${ultima}`;
  } catch {
    return null;
  }
}

/** Ids por lectura de `fetchArbolRutinas`: acota el largo de la URL de PostgREST (`in.(...)`). */
const ARBOL_RUTINAS_LOTE = 150;

/**
 * GOZS-1276: árbol días → ejercicios de los planes dados, en una lectura anidada de PostgREST
 * por cada lote de ARBOL_RUTINAS_LOTE planes (en paralelo). Lo pide el cliente cuando el SSR
 * entregó el dataset con `arbolRutinasPendiente`. undefined si alguna lectura falla.
 */
export async function fetchArbolRutinas(
  planIds: string[],
  client: SupabaseClient<Database> = supabase,
): Promise<{ dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] } | undefined> {
  const ids = [...new Set(planIds.filter((id) => typeof id === "string" && id.length > 0))];
  if (ids.length === 0) return { dias: [], ejerciciosEnRutina: [] };
  try {
    const lotes: string[][] = [];
    for (let i = 0; i < ids.length; i += ARBOL_RUTINAS_LOTE) lotes.push(ids.slice(i, i + ARBOL_RUTINAS_LOTE));
    const respuestas = await Promise.all(
      lotes.map((lote) => client.from("dias_rutina").select(DIAS_CON_EJERCICIOS_SELECT).in("plan_id", lote)),
    );
    if (respuestas.some((r) => r.error)) return undefined;
    return aplanarArbolRutinas(respuestas.flatMap((r) => (r.data ?? []) as unknown as DiaConEjercicios[]));
  } catch {
    return undefined;
  }
}

/**
 * GOZS-1403: recarga liviana tras guardar, asignar, duplicar o archivar una rutina.
 * Recibe `{ userId, userRol }` y `alumnoIds` del store para evitar `auth.getUser()`, `perfiles`,
 * tablas financieras y el catálogo de ejercicios: relee únicamente `planes_entrenamiento` y, en
 * paralelo, el árbol (`dias_rutina` + `ejercicios_en_rutina`) de los planes afectados.
 */
export async function fetchPlanesYArbolAfectado(
  params: {
    userId?: string | null;
    userRol?: string | null;
    alumnoIds?: string[];
    planIdsAfectados?: string[];
  },
  client: SupabaseClient<Database> = supabase,
): Promise<{
  planes: PlanEntrenamiento[];
  arbolAfectado?: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };
  planIdsAfectados: string[];
  planesError: string | null;
} | null> {
  try {
    const { currentUserId, currentUserRol } = await resolveAuthScope(client, {
      userId: params.userId,
      userRol: params.userRol,
    });
    const alumnoIds = (params.alumnoIds ?? []).filter(
      (id): id is string => typeof id === "string" && id.length > 0,
    );
    const planIdsAfectados = [
      ...new Set(
        (params.planIdsAfectados ?? []).filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        ),
      ),
    ];

    const planesQuery = client.from("planes_entrenamiento").select(PLANES_DATASET_COLUMNS);
    let planesPromise: Promise<{ data: unknown; error: unknown }>;
    if (currentUserRol === "ALUMNO" && currentUserId && typeof (planesQuery as any).eq === "function") {
      planesPromise = (planesQuery as any)
        .eq("alumno_id", currentUserId)
        .order("created_at", { ascending: false });
    } else if (typeof (planesQuery as any).or === "function") {
      const scopeParts = ["alumno_id.is.null"];
      if (currentUserId) scopeParts.push(`profesor_id.eq.${currentUserId}`);
      if (alumnoIds.length > 0) scopeParts.push(`alumno_id.in.(${alumnoIds.join(",")})`);
      planesPromise = (planesQuery as any)
        .or(scopeParts.join(","))
        .order("created_at", { ascending: false });
    } else {
      planesPromise = (planesQuery as any).order("created_at", { ascending: false });
    }

    const [planesRes, arbolAfectado] = await Promise.all([
      planesPromise,
      planIdsAfectados.length > 0 ? fetchArbolRutinas(planIdsAfectados, client) : Promise.resolve(undefined),
    ]);

    if (planesRes?.error) {
      return {
        planes: [],
        arbolAfectado,
        planIdsAfectados,
        planesError: "No se pudieron cargar las rutinas.",
      };
    }

    return {
      planes: ((planesRes?.data as PlanEntrenamiento[]) ?? []),
      arbolAfectado,
      planIdsAfectados,
      planesError: null,
    };
  } catch {
    return null;
  }
}

export interface AlumnoEstancado {
  alumnoId: string;
  diasSinPR: number;
}

/**
 * Alumnos con 30+ días sin PR habiendo entrenado (GOZS-226). Una sola RPC agregada
 * (GOZS-1256, SECURITY INVOKER): RLS limita a los alumnos del coach y no se bajan series.
 */
export async function fetchAlumnosEstancados(client: SupabaseClient<Database> = supabase): Promise<AlumnoEstancado[]> {
  const { data, error } = await client.rpc("obtener_alumnos_estancados");
  if (error || !Array.isArray(data)) return [];
  return data.map((f) => ({ alumnoId: f.alumno_id, diasSinPR: f.dias_sin_pr }));
}

type EjercicioEnRutinaAnidado = EjercicioEnRutina & { ejercicios: Ejercicio | null };
type DiaAnidado = DiaRutina & { ejercicios_en_rutina: EjercicioEnRutinaAnidado[] | null };

const DIAS_ANIDADOS_SELECT = "*, ejercicios_en_rutina(*, ejercicios(*))";

/**
 * Plan del alumno en 1 lectura de PostgREST con relaciones anidadas (GOZS-1255). Trae el perfil,
 * todos sus planes (sin días) y el árbol del plan ACTIVO más reciente. RLS limita todo a lo propio:
 * con el id de otro alumno no hay perfil visible y devuelve `null`.
 */
export const PLAN_ALUMNO_SELECT = `*, planes:planes_entrenamiento!alumno_id(*), activo:planes_entrenamiento!alumno_id(id, dias_rutina(${DIAS_ANIDADOS_SELECT}))`;

function aplanarDias(diasAnidados: DiaAnidado[]) {
  const dias: DiaRutina[] = [];
  const ejerciciosEnRutina: EjercicioEnRutina[] = [];
  const ejercicios = new Map<string, Ejercicio>();
  for (const { ejercicios_en_rutina, ...dia } of diasAnidados) {
    dias.push(dia as DiaRutina);
    for (const { ejercicios: ejercicio, ...er } of ejercicios_en_rutina ?? []) {
      ejerciciosEnRutina.push(er as EjercicioEnRutina);
      if (ejercicio && !ejercicios.has(ejercicio.id)) ejercicios.set(ejercicio.id, ejercicio);
    }
  }
  // Mismo orden que la lectura anterior aunque PostgREST no respete el orden anidado; sort estable.
  dias.sort((a, b) => a.orden - b.orden);
  ejerciciosEnRutina.sort((a, b) => a.orden - b.orden);
  return { dias, ejerciciosEnRutina, ejercicios: [...ejercicios.values()] };
}

/**
 * Plan real del alumno (GOZS-285, GOZS-1255). La identidad la resuelve el que llama. Sin
 * fallback a datos demo. Devuelve `null` si no hay perfil visible o falla la lectura (el
 * llamador conserva lo cacheado); un alumno sin plan devuelve el dataset con `planes: []`.
 * 1 petición; 2 solo si el alumno no tiene plan ACTIVO y se usa el más reciente.
 */
export async function fetchPlanAlumno(
  alumnoId: string,
  client: SupabaseClient<Database> = supabase,
): Promise<LiveSupabaseDataset | null> {
  if (!alumnoId) return null;
  const res = await client
    .from("perfiles")
    .select(PLAN_ALUMNO_SELECT)
    .eq("id", alumnoId)
    .order("created_at", { referencedTable: "planes", ascending: false })
    .eq("activo.estado", "ACTIVO")
    .order("created_at", { referencedTable: "activo", ascending: false })
    .limit(1, { referencedTable: "activo" })
    .order("orden", { referencedTable: "activo.dias_rutina", ascending: true })
    .maybeSingle();
  if (res.error || !res.data) return null;
  const { planes: planesRaw, activo, ...perfil } = res.data as unknown as Perfil & {
    planes: PlanEntrenamiento[] | null;
    activo: { id: string; dias_rutina: DiaAnidado[] | null }[] | null;
  };
  const alumno = perfil as Perfil;
  const vacio = { alumnos: [alumno], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };

  const planes = planesRaw ?? [];
  const plan = planes.find((p) => p.estado === "ACTIVO") ?? planes[0];
  if (!plan) return vacio;

  let diasAnidados = activo?.[0]?.id === plan.id ? activo[0].dias_rutina : null;
  if (!diasAnidados) {
    // Sin plan ACTIVO: se muestra el más reciente; sus días van en una 2.ª lectura.
    const diasRes = await client
      .from("dias_rutina")
      .select(DIAS_ANIDADOS_SELECT)
      .eq("plan_id", plan.id)
      .order("orden", { ascending: true });
    if (diasRes.error) return null;
    diasAnidados = (diasRes.data as unknown as DiaAnidado[]) ?? [];
  }
  if (diasAnidados.length === 0) return { ...vacio, planes: [plan] };

  return { alumnos: [alumno], planes: [plan], ...aplanarDias(diasAnidados) };
}

/**
 * Historial de cargas real de un alumno para la ficha del Coach (GOZS-1095, B1).
 * Sesiones + series (con nombre de ejercicio) desde Supabase; RLS limita a los
 * alumnos del coach. Devuelve `null` si falla la lectura (el llamador conserva lo cacheado).
 */
export async function fetchHistorialCargasAlumno(
  alumnoId: string,
  client: SupabaseClient<Database> = supabase,
): Promise<HistoricalLoadEntry[] | null> {
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("*, registro_series(*, ejercicios(nombre))")
      .eq("alumno_id", alumnoId)
      .order("fecha", { ascending: false })
      .limit(200);
    if (error || !Array.isArray(data)) return null;
    type SerieConEjercicio = RegistroSerie & { ejercicios: { nombre: string } | null };
    return (data as unknown as (RegistroSesion & { registro_series: SerieConEjercicio[] | null })[]).map(
      ({ registro_series, ...sesion }) => ({
        sesion: sesion as RegistroSesion,
        series: (registro_series ?? [])
          .map(({ ejercicios, ...serie }) => ({ ...serie, ejercicioNombre: ejercicios?.nombre ?? "Ejercicio" }))
          .sort((a, b) => a.numero_serie - b.numero_serie),
      }),
    );
  } catch {
    return null;
  }
}

export interface SesionFechaResumen {
  id: string;
  dia_id: string | null;
  fecha: string;
}

/**
 * Consulta no bloqueante de las últimas sesiones del alumno en `registro_sesiones`
 * para hidratar la racha semanal multi-dispositivo desde Supabase.
 * Devuelve `null` si falla la lectura o no hay conexión (preservando caché local).
 */
export async function fetchSesionesRecientesAlumno(
  alumnoId: string,
  client: SupabaseClient<Database> = supabase,
): Promise<SesionFechaResumen[] | null> {
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("id, dia_id, fecha")
      .eq("alumno_id", alumnoId)
      .eq("estado", "COMPLETADA")
      .order("fecha", { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return null;
    return data
      .filter(
        (r): r is { id: string; dia_id: string | null; fecha: string } =>
          Boolean(r && typeof r.id === "string" && typeof r.fecha === "string"),
      )
      .map((r) => ({ id: r.id, dia_id: r.dia_id ?? null, fecha: r.fecha }));
  } catch {
    return null;
  }
}

export interface SesionEnCursoRemota {
  id: string;
  dia_id: string | null;
  dia_sugerido_id: string | null;
  motivo_cambio_dia: MotivoCambioDia | null;
  fecha: string;
  series: RegistroSerie[];
}

/**
 * De las filas `EN_CURSO` del alumno (con `registro_series`), la más reciente con al menos 1 serie
 * completada y < 3 h de inactividad. La usan la lectura directa y el bloque `sesiones` de
 * `sync_alumno` (GOZS-1442), así la regla de vigencia vive en un solo lugar.
 */
export function elegirSesionEnCursoVigente(
  filas: readonly unknown[],
  ahoraMs: number = Date.now(),
): SesionEnCursoRemota | null {
  type FilaRemota = {
    id?: unknown;
    dia_id?: unknown;
    dia_sugerido_id?: unknown;
    motivo_cambio_dia?: unknown;
    fecha?: unknown;
    registro_series?: RegistroSerie[] | null;
  };

  for (const row of filas as FilaRemota[]) {
    if (typeof row?.id !== "string" || typeof row.fecha !== "string") continue;
    const seriesCompletadas = (row.registro_series ?? [])
      .filter((s) => s && s.completada !== false)
      .sort((a, b) => a.numero_serie - b.numero_serie);
    if (seriesCompletadas.length === 0) continue;

    let ultimaActividadMs = Date.parse(row.fecha);
    for (const s of seriesCompletadas) {
      const ts = Date.parse(s.updated_at || s.created_at || "");
      if (Number.isFinite(ts) && (!Number.isFinite(ultimaActividadMs) || ts > ultimaActividadMs)) {
        ultimaActividadMs = ts;
      }
    }
    if (Number.isFinite(ultimaActividadMs) && ahoraMs - ultimaActividadMs >= MAX_INACTIVIDAD_SESION_MS) {
      continue;
    }

    return {
      id: row.id,
      dia_id: typeof row.dia_id === "string" ? row.dia_id : null,
      dia_sugerido_id: typeof row.dia_sugerido_id === "string" ? row.dia_sugerido_id : null,
      motivo_cambio_dia: (row.motivo_cambio_dia as MotivoCambioDia | null) ?? null,
      fecha: row.fecha,
      series: seriesCompletadas,
    };
  }
  return null;
}

/**
 * Busca la sesión `EN_CURSO` vigente más reciente del alumno en Supabase (con al menos
 * 1 serie completada y < 3 h de inactividad) para retomarla desde un contexto limpio.
 * Devuelve `null` si no hay ninguna vigente o si falla la lectura.
 */
export async function fetchSesionEnCursoAlumno(
  alumnoId: string,
  client: SupabaseClient<Database> = supabase,
  ahoraMs: number = Date.now(),
): Promise<SesionEnCursoRemota | null> {
  try {
    if (!alumnoId) return null;
    const { data, error } = await client
      .from("registro_sesiones")
      .select("id, dia_id, dia_sugerido_id, motivo_cambio_dia, fecha, registro_series(*)")
      .eq("alumno_id", alumnoId)
      .eq("estado", "EN_CURSO")
      .order("fecha", { ascending: false })
      .limit(5);
    if (error || !Array.isArray(data)) return null;
    return elegirSesionEnCursoVigente(data, ahoraMs);
  } catch {
    return null;
  }
}
