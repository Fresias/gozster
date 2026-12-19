import type { SupabaseClient } from "@supabase/supabase-js";
import { MAX_INACTIVIDAD_SESION_MS } from "@/lib/athlete/sesion-vigencia";
import { esAlumno } from "@/lib/es-alumno";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type {
  ConteoDirectorio,
  CursorVistaAlumnos,
  PaginaVistaAlumnos,
} from "@/services/vista-alumnos-service";
import type {
  AlumnoActividad,
  AlumnoCuestionarioInicial,
  Cobro,
  Contratacion,
  Database,
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  EntrenadorStaff,
  Json,
  MotivoCambioDia,
  Perfil,
  PlanCompartido,
  PlanEntrenamiento,
  PlanMembresia,
  RegistroSerie,
  RegistroSesion,
} from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { EJERCICIOS_DATASET_COLUMNS } from "@/services/ejercicios-columnas";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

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
  /**
   * ADR-007 T05b: true si `sync_studio` omitió `planes_entrenamiento` y `planes_compartidos` en el
   * arranque; se cargan bajo demanda al abrir Rutinas, ficha de alumno o vista previa.
   */
  planesPendientes?: boolean;
  /** true si `directorio_p1.siguiente !== null` y faltan páginas para selectores completos. */
  hayMasAlumnosDirectorio?: boolean;
  /** Cursor siguiente del directorio inicial (`directorio_p1.siguiente`) para completar selectores. */
  cursorDirectorioSiguiente?: CursorVistaAlumnos | null;
  /** Versiones devueltas por la última llamada a `sync_studio` para protocolo delta. */
  syncVersiones?: SyncStudioVersiones | null;
  /** Contadores de directorio devueltos por `sync_studio` (8 claves). */
  contadoresDirectorio?: ConteoDirectorio | null;
}

export type EstadoAlumno = Database["public"]["Views"]["v_estado_alumno"]["Row"];

const PERFILES_DATASET_COLUMNS =
  "id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id, profesor_apoyo_id, apoyo_acceso_financiero, acceso_financiero, fecha_baja, created_at, updated_at, telefono, fecha_vencimiento_cuota, ultimo_entreno_at, estado_cuenta, nivel_vista_alumno, peso_corporal_kg, sexo, nombre_preferido, cuestionario_requerido, tambien_entrena";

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


const PAGE_SIZE_EJERCICIOS = 1000;

/**
 * Lee el catálogo completo de ejercicios respetando el límite de 1000 filas de PostgREST.
 * En catálogos <= 999 filas hace exactamente 1 consulta; si alcanza 1000, pagina el resto por clave
 * (`nombre > último`, OPT-19): cada página entra por `ejercicios_nombre_key` sin releer las anteriores,
 * como haría un `offset`. Depende de que `nombre` sea único; si deja de serlo, paginar por `(nombre, id)`.
 * Si el cliente no expone `.limit()`/`.gt()` (mocks livianos en tests), se queda con la primera lectura.
 */
async function fetchTodosLosEjercicios(
  client: SupabaseClient<Database>,
  opciones?: { soloConDueno?: boolean },
): Promise<{ data: Ejercicio[] | null; error: unknown }> {
  // ADR-007 T07: con la biblioteca global ya cacheada, solo hacen falta las filas con dueño (propias
  // o en uso), que la RLS acota a lo que este entrenador puede ver.
  const consulta = () => {
    const q = client.from("ejercicios").select(EJERCICIOS_DATASET_COLUMNS);
    return (opciones?.soloConDueno ? q.not("creado_por", "is", null) : q).order("nombre", { ascending: true });
  };
  const conLimite = (q: any) => (typeof q?.limit === "function" ? q.limit(PAGE_SIZE_EJERCICIOS) : q);
  const firstRes = await conLimite(consulta());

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

  while (true) {
    const q = consulta() as any;
    if (typeof q?.gt !== "function") break;
    const ultimoNombre = acumulado[acumulado.length - 1]!.nombre;
    const pageRes = await conLimite(q.gt("nombre", ultimoNombre));
    if (pageRes?.error || !Array.isArray(pageRes?.data) || pageRes.data.length === 0) break;
    acumulado.push(...(pageRes.data as Ejercicio[]));
    if (pageRes.data.length < PAGE_SIZE_EJERCICIOS) break;
  }

  return { data: acumulado, error: null };
}

/**
 * Lee las reglas de sustitutos por molestia (58) y avisos por bloque (11) desde Supabase.
 * Si la tabla aún no responde o está mockeada vacía, devuelve null para usar el catálogo v1.2 local.
 */
export async function fetchSustitutosYAvisosMolestia(
  clientParam?: SupabaseClient<Database>,
): Promise<{
  reglas: Array<{ bloque_num: number; bloque: string; zona_molestia: string; opciones_codigos: string[] }>;
  avisos: Array<{ bloque_num: number; bloque: string; aviso: string }>;
} | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
    cobros: undefined,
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
    // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
    currentUserId = await idUsuarioValidado(client);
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
  clientParam?: SupabaseClient<Database>,
  options?: FetchDatasetAuthOptions,
): Promise<AgendaAlumnosDataset> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
  clientParam?: SupabaseClient<Database>,
  options?: FetchDatasetAuthOptions,
): Promise<RankingInitialDataset> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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

/** Versiones por bloque devueltas/enviadas al protocolo delta `public.sync_studio(p_versiones)`. */
export interface SyncStudioVersiones {
  perfil?: string;
  staff?: string;
  planes_membresia?: string;
  directorio?: string;
  catalogo?: string;
}

export interface SyncStudioPerfilBloque {
  user_id?: string | null;
  rol?: string | null;
  nombre_completo?: string | null;
  acceso_financiero?: boolean | null;
}

export interface SyncStudioBloques {
  perfil?: SyncStudioPerfilBloque;
  staff?: EntrenadorStaff[];
  planes_membresia?: PlanMembresia[];
  contadores?: ConteoDirectorio;
  directorio_p1?: PaginaVistaAlumnos;
}

/** Respuesta de `public.sync_studio(p_versiones DEFAULT NULL)` (ADR-007 T05a/T05b). */
export interface SyncStudioRpc {
  sin_cambios?: boolean;
  versiones?: SyncStudioVersiones;
  bloques?: SyncStudioBloques;
}

export interface SyncStudioResultado {
  ok: boolean;
  sinCambios: boolean;
  userId: string | null;
  userRole: string;
  coachName: string;
  accesoFinanciero: boolean;
  versiones: SyncStudioVersiones | null;
  bloques: SyncStudioBloques;
  dataset: LiveSupabaseDataset;
  directorioP1: PaginaVistaAlumnos | null;
  contadores: ConteoDirectorio | null;
}

/**
 * Transforma la respuesta JSONB de `public.sync_studio(p_versiones)` al núcleo liviano de
 * `LiveSupabaseDataset` + bloques de perfil y directorio. Nunca incluye cobros, contrataciones,
 * auditoría ni planes de entrenamiento (todos pasan a carga lazy por pestaña/acción).
 */
export function mapearSyncStudioRpc(
  payload: SyncStudioRpc | null | undefined,
  options?: {
    currentUserId?: string | null;
    currentUserRol?: string | null;
  },
): SyncStudioResultado {
  const fallbackUserId = options?.currentUserId ?? null;
  const fallbackRole = normalizeRolOption(options?.currentUserRol) ?? "ENTRENADOR";

  if (!payload || typeof payload !== "object") {
    return {
      ok: false,
      sinCambios: false,
      userId: fallbackUserId,
      userRole: fallbackRole,
      coachName: "",
      accesoFinanciero: false,
      versiones: null,
      bloques: {},
      dataset: {
        ...emptyDataset(),
        currentUserId: fallbackUserId,
        currentUserRol: fallbackRole,
        datasetError: "No se pudieron cargar los alumnos.",
        planesError: null,
        arbolRutinasPendiente: true,
        planesPendientes: true,
        catalogoPendiente: true,
        ejerciciosError: null,
      },
      directorioP1: null,
      contadores: null,
    };
  }

  const bloques = payload.bloques && typeof payload.bloques === "object" ? payload.bloques : {};
  const perfil = bloques.perfil;
  const resolvedUserId = perfil?.user_id || fallbackUserId;
  const resolvedRole = normalizeRolOption(perfil?.rol ?? options?.currentUserRol) ?? "ENTRENADOR";
  const coachName = perfil?.nombre_completo ?? "";
  const accesoFinanciero = perfil?.acceso_financiero === true;
  const directorioP1 =
    bloques.directorio_p1 && Array.isArray(bloques.directorio_p1.filas)
      ? { filas: bloques.directorio_p1.filas, siguiente: bloques.directorio_p1.siguiente ?? null }
      : null;
  const contadores =
    bloques.contadores && typeof bloques.contadores.todos === "number" ? bloques.contadores : null;
  const alumnos = (directorioP1?.filas ?? []) as Perfil[];
  const planesMembresia = Array.isArray(bloques.planes_membresia) ? bloques.planes_membresia : [];
  const entrenadoresStaff = Array.isArray(bloques.staff) ? bloques.staff : [];
  const versiones = payload.versiones && typeof payload.versiones === "object" ? payload.versiones : null;

  return {
    ok: true,
    sinCambios: payload.sin_cambios === true,
    userId: resolvedUserId,
    userRole: resolvedRole,
    coachName,
    accesoFinanciero,
    versiones,
    bloques,
    directorioP1,
    contadores,
    dataset: {
      alumnos,
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      ejerciciosError: null,
      datasetError: null,
      planesError: null,
      arbolRutinasPendiente: true,
      planesPendientes: true,
      catalogoPendiente: true,
      alumnoActividades: [],
      contrataciones: [],
      planesMembresia,
      cobros: undefined,
      estadosAlumno: undefined,
      currentUserId: resolvedUserId,
      currentUserRol: resolvedRole,
      accesoFinanciero,
      planesCompartidos: [],
      entrenadoresStaff,
      hayMasAlumnosDirectorio: Boolean(directorioP1?.siguiente),
      cursorDirectorioSiguiente: directorioP1?.siguiente ?? null,
      syncVersiones: versiones,
      contadoresDirectorio: contadores,
    },
  };
}

/**
 * ADR-007 T05b: sincronización incremental única de Coach Studio vía `public.sync_studio(p_versiones)`.
 * Reemplaza el volcado masivo anterior con 1 viaje acotado al núcleo chico (`perfil`, `staff`,
 * `planes_membresia`, `contadores`, `directorio_p1`).
 */
export async function syncStudioDesdeSupabase(
  clientParam?: SupabaseClient<Database>,
  options?: {
    versiones?: SyncStudioVersiones | null;
    currentUserId?: string | null;
    currentUserRol?: string | null;
  },
): Promise<SyncStudioResultado> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const pVersiones = options?.versiones ?? null;
    const { data, error } = await client.rpc("sync_studio", {
      p_versiones: pVersiones as unknown as Json,
    });
    if (error || !data) {
      console.warn("Aviso cargando sync_studio (sin datos de respaldo):", error?.message ?? "");
      return mapearSyncStudioRpc(null, {
        currentUserId: options?.currentUserId,
        currentUserRol: options?.currentUserRol,
      });
    }
    return mapearSyncStudioRpc(data as unknown as SyncStudioRpc, {
      currentUserId: options?.currentUserId,
      currentUserRol: options?.currentUserRol,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn("Excepción al conectar con sync_studio (sin datos de respaldo):", msg);
    const res = mapearSyncStudioRpc(null, {
      currentUserId: options?.currentUserId,
      currentUserRol: options?.currentUserRol,
    });
    res.dataset.datasetError = "No se pudieron cargar los alumnos: error de conexión.";
    return res;
  }
}

/**
 * GOZS-1658 (OPT-15): lista de planes de Rutinas con `dias_count` y `ejercicios_count`, en 1 RPC
 * (`vista_planes_rutinas`). El alcance lo decide la RLS de `planes_entrenamiento` en el servidor:
 * sin ids de alumnos en la URL y sin el corte de 1.000 filas de PostgREST (devuelve un solo jsonb).
 * `{ error: true }` si la RPC falla o la respuesta no tiene la forma esperada.
 */
export async function fetchPlanesRutinas(
  clientParam?: SupabaseClient<Database>,
): Promise<{ planes: PlanEntrenamiento[]; error: false } | { planes: null; error: true }> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("vista_planes_rutinas");
  const planes = (data as { planes?: unknown } | null)?.planes;
  if (error || !Array.isArray(planes)) return { planes: null, error: true };
  return { planes: planes as PlanEntrenamiento[], error: false };
}

/**
 * Carga lazy acotada de `planes_entrenamiento` y `planes_compartidos` (sin cobros, contrataciones
 * ni perfiles). Se dispara al abrir Rutinas, ficha de alumno, constructor o vista previa.
 * GOZS-1658: los planes salen de `fetchPlanesRutinas` (con conteos); los parámetros de alcance
 * quedan por compatibilidad: solo `userRol` decide si se piden las plantillas compartidas.
 */
export async function fetchPlanesYCompartidosLazy(
  params?: {
    userId?: string | null;
    userRol?: string | null;
    alumnoIds?: string[];
  },
  clientParam?: SupabaseClient<Database>,
): Promise<{
  planes: PlanEntrenamiento[];
  planesCompartidos: PlanCompartido[];
  planesError: string | null;
}> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const currentUserRol = normalizeRolOption(params?.userRol);
    const planesPromise = fetchPlanesRutinas(client);

    const planesCompartidosPromise: Promise<{ data: unknown; error: unknown }> =
      currentUserRol === "ALUMNO"
        ? Promise.resolve({ data: [], error: null })
        : Promise.resolve(
            (client as any)
              .from("planes_compartidos")
              .select(PLANES_COMPARTIDOS_DATASET_COLUMNS)
              .order("created_at", { ascending: false }),
          ).catch(() => ({ data: [], error: null }));

    const [planesRes, compartidosRes] = await Promise.all([planesPromise, planesCompartidosPromise]);
    if (planesRes.error) {
      return {
        planes: [],
        planesCompartidos: [],
        planesError: "No se pudieron cargar las rutinas.",
      };
    }
    return {
      planes: planesRes.planes,
      planesCompartidos:
        !compartidosRes?.error && Array.isArray(compartidosRes?.data)
          ? (compartidosRes.data as PlanCompartido[])
          : [],
      planesError: null,
    };
  } catch {
    return {
      planes: [],
      planesCompartidos: [],
      planesError: "No se pudieron cargar las rutinas: error de conexión.",
    };
  }
}

export interface FichaAlumnoComercialLazy {
  contrataciones: Contratacion[];
  cobros: Cobro[];
  alumnoActividades: AlumnoActividad[];
  estadosAlumno: EstadoAlumno[] | undefined;
}

/**
 * Carga lazy acotada a 1 alumno al abrir su ficha (`StudentDetail`): consulta únicamente las filas
 * de ese alumno (`.eq("alumno_id", alumnoId)`) en `contrataciones`, `cobros`, `alumno_actividades`
 * y `v_estado_alumno` bajo RLS. (Nota: `obtener_ficha_alumno_actividades` fue podada en GOZS-691).
 */
export async function fetchFichaAlumnoComercialLazy(
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<FichaAlumnoComercialLazy | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  if (!alumnoId) return null;
  try {
    const safe = <T,>(fn: () => Promise<T>, fallback: T): Promise<T> =>
      Promise.resolve().then(fn).catch(() => fallback);

    const [contratacionesRes, cobrosRes, actividadesRes, estadoRes] = await Promise.all([
      safe(
        () =>
          Promise.resolve(
            client
              .from("contrataciones")
              .select(CONTRATACIONES_DATASET_COLUMNS)
              .eq("alumno_id", alumnoId)
              .order("created_at", { ascending: false }),
          ),
        { data: [], error: null } as { data: unknown; error: unknown },
      ),
      safe(
        () =>
          Promise.resolve(
            client
              .from("cobros")
              .select(COBROS_DATASET_COLUMNS)
              .eq("alumno_id", alumnoId)
              .order("fecha_vencimiento", { ascending: false }),
          ),
        { data: [], error: null } as { data: unknown; error: unknown },
      ),
      safe(
        () =>
          Promise.resolve(
            client
              .from("alumno_actividades")
              .select(ALUMNO_ACTIVIDADES_DATASET_COLUMNS)
              .eq("alumno_id", alumnoId)
              .order("created_at", { ascending: true }),
          ),
        { data: [], error: null } as { data: unknown; error: unknown },
      ),
      safe(
        () =>
          Promise.resolve(
            client
              .from("v_estado_alumno")
              .select(ESTADO_ALUMNO_DATASET_COLUMNS)
              .eq("alumno_id", alumnoId),
          ),
        { data: null, error: { message: "sin lectura" } } as { data: unknown; error: unknown },
      ),
    ]);

    const contrataciones = !contratacionesRes?.error && Array.isArray(contratacionesRes?.data)
      ? (contratacionesRes.data as Contratacion[])
      : [];
    const cobros = !cobrosRes?.error && Array.isArray(cobrosRes?.data)
      ? (cobrosRes.data as Cobro[])
      : [];
    const alumnoActividades: AlumnoActividad[] =
      !actividadesRes?.error && Array.isArray(actividadesRes?.data)
        ? (actividadesRes.data as AlumnoActividad[])
        : [];
    const estadosAlumno =
      !estadoRes?.error && Array.isArray(estadoRes?.data)
        ? (estadoRes.data as EstadoAlumno[])
        : undefined;

    return { contrataciones, cobros, alumnoActividades, estadosAlumno };
  } catch {
    return null;
  }
}

/**
 * Recorre páginas de `public.vista_alumnos` bajo demanda para selectores secundarios
 * (`chat-fab`, `class-agenda`, `athlete-preview-modal`, `ranking-studio`) cuando el store aún no
 * tiene alumnos o cuando `directorio_p1.siguiente !== null` (> 50 alumnos).
 */
export async function fetchAlumnosDirectorioLazy(
  clientParam?: SupabaseClient<Database>,
  options?: { cursorInicial?: CursorVistaAlumnos | null; maxPaginas?: number },
): Promise<{ alumnos: Perfil[]; completo: boolean; siguienteCursor: CursorVistaAlumnos | null }> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const maxPaginas = options?.maxPaginas ?? 20;
  const acumulados = new Map<string, Perfil>();
  let cursor: CursorVistaAlumnos | null = options?.cursorInicial ?? null;
  let completo = true;

  try {
    for (let i = 0; i < maxPaginas; i++) {
      const { data, error } = await client.rpc("vista_alumnos", {
        p_cursor: cursor as unknown as Json,
        p_limite: 50,
        p_filtro: { pestana: "activos" } as unknown as Json,
      });
      if (error || !data) {
        completo = false;
        break;
      }
      const pagina = data as unknown as Partial<PaginaVistaAlumnos>;
      const filas = Array.isArray(pagina.filas) ? pagina.filas : [];
      for (const fila of filas) {
        if (fila?.id) acumulados.set(fila.id, fila as Perfil);
      }
      if (!pagina.siguiente) {
        completo = true;
        cursor = null;
        break;
      }
      cursor = pagina.siguiente;
      if (i === maxPaginas - 1) completo = false;
    }
  } catch {
    completo = false;
  }

  return {
    alumnos: [...acumulados.values()],
    completo,
    siguienteCursor: completo ? null : cursor,
  };
}

/**
 * Relee v_estado_alumno (GOZS-694) tras una mutación de contrataciones o cobros.
 * undefined si la lectura falla: quien llama conserva el estado previo.
 */
export async function fetchEstadosAlumno(
  clientParam?: SupabaseClient<Database>,
): Promise<EstadoAlumno[] | undefined> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const { data, error } = await client.from("v_estado_alumno").select(ESTADO_ALUMNO_DATASET_COLUMNS);
    return !error && Array.isArray(data) ? (data as EstadoAlumno[]) : undefined;
  } catch {
    return undefined;
  }
}

const ERROR_CATALOGO = "No se pudo cargar la biblioteca de ejercicios.";

/** Ruta que sirve la biblioteca global desde la caché remota (ADR-007 T07, GOZS-1545). */
export const RUTA_CATALOGO_GLOBAL = "/api/catalogo-ejercicios";

const esEjercicio = (x: unknown): x is Ejercicio =>
  typeof x === "object" && x !== null && typeof (x as Ejercicio).id === "string" && typeof (x as Ejercicio).nombre === "string";

/**
 * Biblioteca global (`creado_por IS NULL`) desde `'use cache: remote'`. null si la ruta no está
 * (sin señal, entorno sin clave de servicio, respuesta inválida): el llamador lee como siempre.
 */
async function fetchCatalogoGlobalCacheado(): Promise<Ejercicio[] | null> {
  try {
    const res = await fetch(RUTA_CATALOGO_GLOBAL, { credentials: "same-origin" });
    if (!res.ok) return null;
    const cuerpo = (await res.json()) as { ejercicios?: unknown };
    const filas = cuerpo?.ejercicios;
    if (!Array.isArray(filas) || !filas.every(esEjercicio)) return null;
    // Defensa: de la caché compartida solo se aceptan filas sin dueño.
    return filas.filter((e) => e.creado_por == null);
  } catch {
    return null;
  }
}

/** Global + con dueño, en orden por nombre y sin repetir ids. */
function fusionarCatalogo(global: Ejercicio[], conDueno: Ejercicio[]): Ejercicio[] {
  const porId = new Map<string, Ejercicio>();
  for (const e of global) porId.set(e.id, e);
  for (const e of conDueno) porId.set(e.id, e);
  return [...porId.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/**
 * Catálogo completo de ejercicios, leído aparte del dataset (lo pide el navegador una vez).
 * ADR-007 T07: la parte global llega de la caché remota y solo las filas con dueño (RLS) se leen con
 * la sesión del entrenador; si la caché no responde, se lee todo como antes.
 */
export async function fetchCatalogoEjercicios(
  clientParam?: SupabaseClient<Database>,
): Promise<{ ejercicios: Ejercicio[]; error: string | null }> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const global = await fetchCatalogoGlobalCacheado();
    if (global) {
      const conDueno = await fetchTodosLosEjercicios(client, { soloConDueno: true });
      if (!conDueno.error && Array.isArray(conDueno.data)) {
        return { ejercicios: fusionarCatalogo(global, conDueno.data), error: null };
      }
    }
    const res = await fetchTodosLosEjercicios(client);
    if (res.error || !Array.isArray(res.data)) return { ejercicios: [], error: ERROR_CATALOGO };
    return { ejercicios: res.data, error: null };
  } catch {
    return { ejercicios: [], error: `${ERROR_CATALOGO.slice(0, -1)}: error de conexión.` };
  }
}

/**
 * Versión del catálogo visible para el usuario (GOZS-1565 / OPT-10): `version_catalogo_ejercicios`
 * la lee de una fila que mantienen triggers, sin contar la tabla; respeta la RLS de cada usuario.
 * Lleva delante la cantidad de columnas que lee la app, para invalidar copias de otro formato.
 * Sirve para saber si una copia guardada del catálogo sigue vigente. null si no se pudo leer.
 */
export async function fetchVersionCatalogoEjercicios(
  clientParam?: SupabaseClient<Database>,
): Promise<string | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const { data, error } = await client.rpc("version_catalogo_ejercicios");
    if (error || typeof data !== "string" || data.length === 0) return null;
    return `${EJERCICIOS_DATASET_COLUMNS.length}:${data}`;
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
  clientParam?: SupabaseClient<Database>,
): Promise<{ dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] } | undefined> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
 * Evita `auth.getUser()`, `perfiles`, tablas financieras y el catálogo de ejercicios: relee la
 * lista de planes (`vista_planes_rutinas`, GOZS-1658) y, en paralelo, el árbol (`dias_rutina` +
 * `ejercicios_en_rutina`) de los planes afectados. `userId`, `userRol` y `alumnoIds` quedan por
 * compatibilidad: el alcance ya no viaja en la URL, lo decide la RLS.
 */
export async function fetchPlanesYArbolAfectado(
  params: {
    userId?: string | null;
    userRol?: string | null;
    alumnoIds?: string[];
    planIdsAfectados?: string[];
  },
  clientParam?: SupabaseClient<Database>,
): Promise<{
  planes: PlanEntrenamiento[];
  arbolAfectado?: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };
  planIdsAfectados: string[];
  planesError: string | null;
} | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const planIdsAfectados = [
      ...new Set(
        (params.planIdsAfectados ?? []).filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        ),
      ),
    ];

    const [planesRes, arbolAfectado] = await Promise.all([
      fetchPlanesRutinas(client),
      planIdsAfectados.length > 0 ? fetchArbolRutinas(planIdsAfectados, client) : Promise.resolve(undefined),
    ]);

    if (planesRes.error) {
      return {
        planes: [],
        arbolAfectado,
        planIdsAfectados,
        planesError: "No se pudieron cargar las rutinas.",
      };
    }

    return {
      planes: planesRes.planes,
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
export async function fetchAlumnosEstancados(clientParam?: SupabaseClient<Database>): Promise<AlumnoEstancado[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
  clientParam?: SupabaseClient<Database>,
): Promise<LiveSupabaseDataset | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
  clientParam?: SupabaseClient<Database>,
): Promise<HistoricalLoadEntry[] | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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

/** OPT-03: cursor del historial de la ficha (clave `(fecha, id)`, de la más nueva a la más vieja). */
export interface CursorHistorialFicha {
  fecha: string;
  id: string;
}

/** OPT-03: entrada de `public.ficha_alumno(p_alumno_id, p_sesiones)`. */
export interface PaginaFichaAlumno {
  limite?: number;
  cursor?: CursorHistorialFicha | null;
  /** true al pedir más sesiones por scroll: la respuesta trae solo `historial`. */
  soloHistorial?: boolean;
}

/** OPT-03: marcas sobre todo el historial (no solo lo cargado). */
export interface MarcasFichaAlumno {
  /** Mejor peso por (ejercicio, repeticiones): el 1RM se calcula en el cliente con `formulas-1rm`. */
  mejores: { ejercicio_id: string; ejercicioNombre: string; reps: number; peso_kg: number }[];
  /** Sesiones en las que un ejercicio superó su mejor peso de todas las sesiones anteriores. */
  prs: { sesion_id: string; ejercicio_id: string; peso_kg: number }[];
}

/** OPT-03: la ficha del alumno en un pedido. Los bloques que no sean `historial` faltan con `soloHistorial`. */
export interface FichaAlumnoRespuesta {
  historial: HistoricalLoadEntry[];
  siguiente: CursorHistorialFicha | null;
  adherencia?: { fechas: string[]; primera: string | null };
  cuestionario?: AlumnoCuestionarioInicial | null;
  cuestionarioRequerido?: boolean | null;
  rutinas?: { dias: DiaRutina[]; ejerciciosEnRutina: EjercicioEnRutina[] };
  totalSesiones?: number;
  marcas?: MarcasFichaAlumno;
}

/** Error de la ficha: `sinAcceso` cuando la base respondió 42501 (entrenador ajeno). */
export class FichaAlumnoError extends Error {
  constructor(
    message: string,
    readonly sinAcceso: boolean,
  ) {
    super(message);
    this.name = "FichaAlumnoError";
  }
}

/**
 * OPT-03 (GOZS-1654): historial paginado, adherencia, cuestionario y rutinas del alumno en 1 RPC.
 * Reemplaza 8 a 12 lecturas sueltas al abrir la ficha. Lanza `FichaAlumnoError` si la lectura falla.
 */
export async function fetchFichaAlumno(
  alumnoId: string,
  pagina?: PaginaFichaAlumno,
  clientParam?: SupabaseClient<Database>,
): Promise<FichaAlumnoRespuesta> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const p_sesiones = pagina
    ? ({
        limite: pagina.limite ?? null,
        cursor: pagina.cursor ?? null,
        solo_historial: pagina.soloHistorial ?? false,
      } as Json)
    : undefined;
  const { data, error } = await client.rpc("ficha_alumno", {
    p_alumno_id: alumnoId,
    ...(p_sesiones !== undefined ? { p_sesiones } : {}),
  });
  if (error || !data || typeof data !== "object") {
    const sinAcceso = (error as { code?: string } | null)?.code === "42501";
    throw new FichaAlumnoError(
      sinAcceso ? "No tenés acceso a la ficha de este alumno." : "No pudimos cargar la ficha del alumno.",
      sinAcceso,
    );
  }
  type Bruta = {
    historial?: { filas?: HistoricalLoadEntry[] | null; siguiente?: CursorHistorialFicha | null };
    adherencia?: { fechas?: string[] | null; primera?: string | null };
    cuestionario?: AlumnoCuestionarioInicial | null;
    cuestionario_requerido?: boolean | null;
    rutinas?: { dias?: DiaRutina[] | null; ejercicios_en_rutina?: EjercicioEnRutina[] | null };
    total_sesiones?: number | null;
    marcas?: { mejores?: MarcasFichaAlumno["mejores"] | null; prs?: MarcasFichaAlumno["prs"] | null };
  };
  const r = data as unknown as Bruta;
  return {
    historial: r.historial?.filas ?? [],
    siguiente: r.historial?.siguiente ?? null,
    ...(r.adherencia
      ? { adherencia: { fechas: r.adherencia.fechas ?? [], primera: r.adherencia.primera ?? null } }
      : {}),
    ...("cuestionario" in r ? { cuestionario: r.cuestionario ?? null } : {}),
    ...("cuestionario_requerido" in r ? { cuestionarioRequerido: r.cuestionario_requerido ?? null } : {}),
    ...(r.rutinas
      ? { rutinas: { dias: r.rutinas.dias ?? [], ejerciciosEnRutina: r.rutinas.ejercicios_en_rutina ?? [] } }
      : {}),
    ...(typeof r.total_sesiones === "number" ? { totalSesiones: r.total_sesiones } : {}),
    ...(r.marcas
      ? {
          marcas: {
            // numeric llega como número en jsonb; se normaliza por si un proxy lo serializa como texto.
            mejores: (r.marcas.mejores ?? []).map((m) => ({ ...m, peso_kg: Number(m.peso_kg), reps: Number(m.reps) })),
            prs: (r.marcas.prs ?? []).map((m) => ({ ...m, peso_kg: Number(m.peso_kg) })),
          },
        }
      : {}),
  };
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
  clientParam?: SupabaseClient<Database>,
): Promise<SesionFechaResumen[] | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
  clientParam?: SupabaseClient<Database>,
  ahoraMs: number = Date.now(),
): Promise<SesionEnCursoRemota | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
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
