/**
 * GOZS-1769: único punto de acceso de la UI multi-org (Equipo, selector de organización, permisos).
 *
 * - Lo que ya existe en la base (GOZS-1763) se lee y escribe directo: helpers `es_superadmin`,
 *   `mi_rol_org`, `mi_organizacion`, tablas `organizaciones`, `organizacion_miembros`,
 *   `organizacion_features` y la RPC `crear_organizacion`. RLS decide qué filas vuelven.
 * - Las RPC de las etapas 5 a 7 (invitaciones, baja por mayoría, finanzas, avisos) todavía no existen.
 *   Quedan como contrato tipado en `RPC_PENDIENTES`: si la base no tiene la función (PGRST202), la acción
 *   devuelve `no_disponible` y la UI lo dice, sin inventar SQL ni simular el resultado. Cuando las etapas
 *   creen las RPC con otro nombre o firma, se ajusta solo este archivo.
 */
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import type { DiasVeFinanzas } from "@/lib/acceso-equipo";
import type { ContextoOrg, RolOrganizacion } from "@/lib/permisos-org";

export type RolInvitable = RolOrganizacion;

export interface Organizacion {
  id: string;
  nombre: string;
  slug: string;
  /** Alumnos activos; `null` si no se pudo contar. */
  alumnos: number | null;
}

export interface MiembroEquipo {
  perfilId: string;
  nombre: string;
  email: string | null;
  rol: Exclude<RolOrganizacion, "ALUMNO">;
  /** Finanzas en solo lectura vigentes hoy: un permiso con la fecha de fin pasada llega en `false`. */
  veFinanzas: boolean;
  /** Último día con finanzas (`YYYY-MM-DD`, calendario del gimnasio); `null` o ausente = sin fecha de fin. */
  veFinanzasHasta?: string | null;
  tambienEntrena: boolean;
  /** Alumnos asignados como profesor principal. */
  alumnos: number;
  /** Alumnos de la organización asignados como titular o apoyo; ausente si la base todavía no lo informa. */
  alumnosAsignados?: number | null;
  /** Cuántos alumnos de la organización ve: todos si es head coach, sus asignados si es coach. */
  alumnosVisibles?: number | null;
}

/** Equipo en una lectura (`listar_equipo_org`). */
export interface EquipoLeido {
  miembros: MiembroEquipo[];
  /** Alumnos de la organización; `null` si la base todavía no lo informa. */
  totalAlumnos: number | null;
}

export interface InvitacionPendiente {
  id: string;
  email: string;
  rol: RolInvitable;
  /** GOZS-1841: vencimiento (`expira_at`); `null` si la base no lo devolvió. */
  expiraAt?: string | null;
}

export interface VotoBaja {
  perfilId: string;
  nombre: string;
  aprobo: boolean;
}

export interface PedidoBajaHeadCoach {
  id: string;
  afectadoId: string;
  solicitanteId: string;
  estado: "PENDIENTE" | "VENCIDO";
  /** Solo votantes: el afectado no vota (spec §3). */
  votos: VotoBaja[];
  necesarias: number;
  venceEl: string;
}

export interface AvisoAltaAlumno {
  id: string;
  coachNombre: string;
  alumnoId: string;
  alumnoNombre: string;
  /** Monto del cobro pendiente; `null` = sin precio definido (nunca se muestra $0). */
  montoPendiente: number | null;
}

export interface ContextoOrgLeido extends ContextoOrg {
  organizacionId: string | null;
  organizacionNombre: string | null;
}

export type CodigoErrorOrg =
  | "no_disponible"
  | "duplicado"
  | "otra_organizacion"
  | "sin_permiso"
  | "no_habilitado"
  | "nombre_existente"
  | "invalido"
  | "red";

export interface ErrorOrg {
  codigo: CodigoErrorOrg;
  mensaje: string;
}

export type ResultadoOrg<T> = { ok: true; data: T } | { ok: false; error: ErrorOrg };

/** RPC de etapas 5-7 que la UI espera (contrato a confirmar por GOZS-1766/1767/1768). */
export const RPC_PENDIENTES = {
  invitar: "invitar_miembro_org", // (p_email text, p_rol rol_organizacion, p_tambien_entrena boolean, p_organizacion_id uuid DEFAULT NULL)
  listarInvitaciones: "listar_invitaciones_org", // (p_organizacion_id uuid) → {id, email, rol}[]
  cambiarRol: "cambiar_rol_miembro", // (p_perfil_id uuid, p_rol rol_organizacion)
  fijarVeFinanzas: "fijar_ve_finanzas_coach", // (p_perfil_id uuid, p_habilitado boolean, p_dias integer DEFAULT NULL)
  listarEquipo: "listar_equipo_org", // (p_organizacion_id uuid DEFAULT NULL) → { total_alumnos, miembros[] }
  darDeBaja: "dar_baja_miembro", // (p_perfil_id uuid, p_reasignar_a uuid DEFAULT NULL)
  pedirBajaHeadCoach: "pedir_baja_head_coach", // (p_perfil_id uuid) → uuid
  votarBajaHeadCoach: "votar_baja_head_coach", // (p_pedido_id uuid, p_aprueba boolean)
  cancelarPedidoBaja: "cancelar_pedido_baja", // (p_pedido_id uuid)
  bajaDirectaHeadCoach: "baja_directa_head_coach", // (p_perfil_id uuid), solo superadmin
  listarPedidosBaja: "listar_pedidos_baja", // (p_organizacion_id uuid) → PedidoBajaHeadCoach (snake_case)[]
  listarAvisosAlta: "listar_avisos_alta_alumno", // () → AvisoAltaAlumno (snake_case)[]
  descartarAvisoAlta: "descartar_aviso_alta_alumno", // (p_aviso_id uuid)
  fijarOrgActiva: "fijar_organizacion_activa", // (p_organizacion_id uuid), solo superadmin
} as const;

export const FEATURE_CATALOGO = "CATALOGO_EJERCICIOS";

interface ErrorPostgrest {
  code?: string;
  message?: string;
  status?: number;
}

/** Cliente mínimo (en tests se inyecta uno falso). */
export interface ClienteOrg {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: ErrorPostgrest | null }>;
  // El query builder de supabase-js es encadenable y awaitable; se tipa laxo para no atar el contrato a él.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (tabla: string) => any;
  /** Edge Functions (GOZS-1781: invitacion-miembro). */
  functions?: {
    invoke: (fn: string, opts: { body: Record<string, unknown> }) => PromiseLike<{ data: unknown; error: unknown }>;
  };
}

const MENSAJES: Record<CodigoErrorOrg, string> = {
  no_disponible: "Esta acción todavía no está disponible.",
  duplicado: "Ya hay una invitación o una persona con ese mail.",
  otra_organizacion: "Esa persona ya pertenece a otra organización.",
  sin_permiso: "No tenés permiso para esta acción.",
  no_habilitado: "La creación de más organizaciones todavía no está habilitada en la plataforma.",
  nombre_existente: "Ya existe una organización con ese nombre.",
  invalido: "Revisá los datos e intentá de nuevo.",
  red: "No pudimos completar la acción. Revisá la conexión e intentá de nuevo.",
};

const fallo = (codigo: CodigoErrorOrg, mensaje?: string): { ok: false; error: ErrorOrg } => ({
  ok: false,
  error: { codigo, mensaje: mensaje ?? MENSAJES[codigo] },
});

export function traducirError(error: ErrorPostgrest): ErrorOrg {
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  if (code === "PGRST202" || code === "42883" || error.status === 404) return fallo("no_disponible").error;
  // GOZS-1905: el candado de segunda organización (ADR-008 §2.4.4) también es 42501, pero no es falta de permiso.
  if (code === "42501" && msg.includes("segunda organiz")) return fallo("no_habilitado").error;
  if (code === "42501") return fallo("sin_permiso").error;
  if (msg.includes("otra organiz")) return fallo("otra_organizacion").error;
  if (code === "23505") return fallo(msg.includes("slug") || msg.includes("nombre") ? "nombre_existente" : "duplicado").error;
  if (code === "22023" || code === "23514") return fallo("invalido", error.message || undefined).error;
  return fallo("red").error;
}

async function cliente(c?: ClienteOrg): Promise<ClienteOrg> {
  return c ?? ((await obtenerClienteNavegador()) as unknown as ClienteOrg);
}

async function llamar<T>(fn: string, args: Record<string, unknown>, c?: ClienteOrg): Promise<ResultadoOrg<T>> {
  try {
    const { data, error } = await (await cliente(c)).rpc(fn, args);
    if (error) return { ok: false, error: traducirError(error) };
    return { ok: true, data: data as T };
  } catch {
    return fallo("red");
  }
}

const esRol = (v: unknown): v is RolOrganizacion => v === "HEAD_COACH" || v === "COACH" || v === "ALUMNO";

// ---------------------------------------------------------------------------------------------------
// Contexto (lo que ya existe en la base)
// ---------------------------------------------------------------------------------------------------

export async function leerContextoOrg(userId: string, c?: ClienteOrg): Promise<ResultadoOrg<ContextoOrgLeido>> {
  try {
    const db = await cliente(c);
    const [sa, rol, org] = await Promise.all([db.rpc("es_superadmin"), db.rpc("mi_rol_org"), db.rpc("mi_organizacion")]);
    // Base sin la fundación (PGRST202): Studio sigue sin organización.
    if (sa.error && traducirError(sa.error).codigo === "no_disponible") {
      return { ok: true, data: { esSuperadmin: false, rol: null, veFinanzas: false, organizacionId: null, organizacionNombre: null } };
    }
    if (sa.error || rol.error || org.error) return fallo("red");
    const organizacionId = typeof org.data === "string" ? org.data : null;
    let organizacionNombre: string | null = null;
    let veFinanzas = false;
    if (organizacionId) {
      // Finanzas de un COACH: responde el mismo helper que decide los montos en la base
      // (`tiene_acceso_financiero`), que ya descuenta un permiso con la fecha de fin pasada.
      const esCoach = rol.data === "COACH";
      const [{ data: o }, fin] = await Promise.all([
        db.from("organizaciones").select("nombre").eq("id", organizacionId).maybeSingle(),
        esCoach ? db.rpc("tiene_acceso_financiero") : Promise.resolve({ data: false, error: null }),
      ]);
      organizacionNombre = (o as { nombre?: string } | null)?.nombre ?? null;
      veFinanzas = esCoach && !fin.error && fin.data === true;
    }
    return {
      ok: true,
      data: {
        esSuperadmin: sa.data === true,
        rol: esRol(rol.data) ? rol.data : null,
        veFinanzas,
        organizacionId,
        organizacionNombre,
      },
    };
  } catch {
    return fallo("red");
  }
}

export async function listarOrganizaciones(c?: ClienteOrg): Promise<ResultadoOrg<Organizacion[]>> {
  try {
    const db = await cliente(c);
    const { data, error } = await db.from("organizaciones").select("id, nombre, slug").is("deleted_at", null).order("nombre");
    if (error) return { ok: false, error: traducirError(error) };
    const filas = (data ?? []) as Array<{ id: string; nombre: string; slug: string }>;
    const conteos = await Promise.all(
      filas.map(async (o) => {
        const r = await db
          .from("organizacion_miembros")
          .select("id", { count: "exact", head: true })
          .eq("organizacion_id", o.id)
          .eq("rol", "ALUMNO")
          .eq("estado", "ACTIVO");
        return r.error ? null : ((r.count as number | null) ?? 0);
      }),
    );
    return { ok: true, data: filas.map((o, i) => ({ ...o, alumnos: conteos[i] ?? null })) };
  } catch {
    return fallo("red");
  }
}

export function slugDeNombre(nombre: string): string {
  return nombre
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export async function crearOrganizacion(nombre: string, c?: ClienteOrg): Promise<ResultadoOrg<string>> {
  const limpio = nombre.trim();
  if (!limpio || !slugDeNombre(limpio)) return fallo("invalido", "El nombre es obligatorio.");
  return llamar<string>("crear_organizacion", { p_nombre: limpio, p_slug: slugDeNombre(limpio) }, c);
}

const ordenarMiembros = (miembros: MiembroEquipo[]): MiembroEquipo[] =>
  miembros.sort((a, b) => (a.rol === b.rol ? a.nombre.localeCompare(b.nombre, "es") : a.rol === "HEAD_COACH" ? -1 : 1));

const entero = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Lectura anterior a `listar_equipo_org` (dos consultas con la RLS de quien llama). Queda como respaldo
 * para una base que todavía no tiene la RPC: sin total de alumnos ni fecha de fin.
 */
async function leerEquipoSinRpc(organizacionId: string, db: ClienteOrg): Promise<ResultadoOrg<EquipoLeido>> {
  const { data, error } = await db
    .from("organizacion_miembros")
    .select("perfil_id, rol, ve_finanzas, perfiles(nombre_completo, email, tambien_entrena)")
    .eq("organizacion_id", organizacionId)
    .eq("estado", "ACTIVO")
    .in("rol", ["HEAD_COACH", "COACH"]);
  if (error) return { ok: false, error: traducirError(error) };
  type Fila = {
    perfil_id: string;
    rol: "HEAD_COACH" | "COACH";
    ve_finanzas: boolean;
    perfiles: { nombre_completo?: string | null; email?: string | null; tambien_entrena?: boolean | null } | null;
  };
  const filas = (data ?? []) as Fila[];
  const ids = filas.map((f) => f.perfil_id);
  const porCoach = new Map<string, number>();
  if (ids.length) {
    const r = await db.from("perfiles").select("profesor_asignado_id").in("profesor_asignado_id", ids).is("fecha_baja", null);
    for (const a of ((r.data ?? []) as Array<{ profesor_asignado_id: string }>)) {
      porCoach.set(a.profesor_asignado_id, (porCoach.get(a.profesor_asignado_id) ?? 0) + 1);
    }
  }
  const miembros = filas.map<MiembroEquipo>((f) => ({
    perfilId: f.perfil_id,
    nombre: f.perfiles?.nombre_completo?.trim() || f.perfiles?.email || "Sin nombre",
    email: f.perfiles?.email ?? null,
    rol: f.rol,
    veFinanzas: f.ve_finanzas === true,
    tambienEntrena: f.perfiles?.tambien_entrena === true,
    alumnos: porCoach.get(f.perfil_id) ?? 0,
  }));
  return { ok: true, data: { miembros: ordenarMiembros(miembros), totalAlumnos: null } };
}

/**
 * Equipo de la organización en un solo viaje: cada persona con su acceso (finanzas vigentes y hasta cuándo),
 * el total de alumnos de la organización y cuántos ve cada una. La base exige head coach de esa organización.
 */
export async function leerEquipo(organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<EquipoLeido>> {
  try {
    const db = await cliente(c);
    const { data, error } = await db.rpc(RPC_PENDIENTES.listarEquipo, { p_organizacion_id: organizacionId });
    if (error) {
      const e = traducirError(error);
      return e.codigo === "no_disponible" ? await leerEquipoSinRpc(organizacionId, db) : { ok: false, error: e };
    }
    type Fila = {
      perfil_id: string;
      nombre_completo?: string | null;
      email?: string | null;
      rol: "HEAD_COACH" | "COACH";
      tambien_entrena?: boolean | null;
      ve_finanzas?: boolean | null;
      ve_finanzas_hasta?: string | null;
      alumnos?: number | null;
      alumnos_asignados?: number | null;
      alumnos_visibles?: number | null;
    };
    const cuerpo = (data ?? {}) as { total_alumnos?: unknown; miembros?: Fila[] | null };
    const miembros = (cuerpo.miembros ?? []).map<MiembroEquipo>((f) => ({
      perfilId: f.perfil_id,
      nombre: f.nombre_completo?.trim() || f.email || "Sin nombre",
      email: f.email ?? null,
      rol: f.rol,
      veFinanzas: f.ve_finanzas === true,
      veFinanzasHasta: f.ve_finanzas === true && typeof f.ve_finanzas_hasta === "string" ? f.ve_finanzas_hasta : null,
      tambienEntrena: f.tambien_entrena === true,
      alumnos: entero(f.alumnos) ?? 0,
      alumnosAsignados: entero(f.alumnos_asignados),
      alumnosVisibles: entero(f.alumnos_visibles),
    }));
    return { ok: true, data: { miembros: ordenarMiembros(miembros), totalAlumnos: entero(cuerpo.total_alumnos) } };
  } catch {
    return fallo("red");
  }
}

/**
 * Lista de miembros para el panel de plataforma. `listar_equipo_org` solo responde la org activa de quien
 * llama (42501 para otra); GOZS-1886: ante ese rechazo se lee la tabla con la RLS de quien llama. El
 * superadmin ve las filas de cualquier org (sin nombre ni mail fuera de la activa); otro rol no ve ninguna.
 */
export async function listarMiembros(organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<MiembroEquipo[]>> {
  const r = await leerEquipo(organizacionId, c);
  if (r.ok) return { ok: true, data: r.data.miembros };
  if (r.error.codigo !== "sin_permiso") return r;
  try {
    const directo = await leerEquipoSinRpc(organizacionId, await cliente(c));
    return directo.ok ? { ok: true, data: directo.data.miembros } : directo;
  } catch {
    return fallo("red");
  }
}

export async function leerCatalogoHabilitado(organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<boolean>> {
  try {
    const db = await cliente(c);
    const { data, error } = await db
      .from("organizacion_features")
      .select("habilitado")
      .eq("organizacion_id", organizacionId)
      .eq("feature", FEATURE_CATALOGO)
      .maybeSingle();
    if (error) return { ok: false, error: traducirError(error) };
    return { ok: true, data: (data as { habilitado?: boolean } | null)?.habilitado === true };
  } catch {
    return fallo("red");
  }
}

/** Solo superadmin (RLS de `organizacion_features`). */
export async function fijarCatalogoHabilitado(
  organizacionId: string,
  habilitado: boolean,
  c?: ClienteOrg,
): Promise<ResultadoOrg<true>> {
  try {
    const db = await cliente(c);
    const { error } = await db
      .from("organizacion_features")
      .upsert({ organizacion_id: organizacionId, feature: FEATURE_CATALOGO, habilitado }, { onConflict: "organizacion_id,feature" });
    if (error) return { ok: false, error: traducirError(error) };
    return { ok: true, data: true };
  } catch {
    return fallo("red");
  }
}

// ---------------------------------------------------------------------------------------------------
// Contratos pendientes (etapas 5-7)
// ---------------------------------------------------------------------------------------------------

export interface DatosInvitacion {
  email: string;
  rol: RolInvitable;
  /** Solo tiene sentido con rol HEAD_COACH. */
  tambienEntrena: boolean;
  /** Superadmin: la org elegida en el selector. */
  organizacionId?: string | null;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** GOZS-1781: lo que devuelve la Edge Function al crear la invitación. */
export interface InvitacionEnviada {
  emailEnviado: boolean;
  /** Enlace para compartir; solo cuando el mail no salió. */
  enlace: string | null;
}

export const EDGE_INVITACION = "invitacion-miembro";

/** Código y mensaje del cuerpo de error de una Edge Function (FunctionsHttpError.context es la Response). */
async function errorDeFuncion(error: unknown): Promise<ErrorOrg> {
  const ctx = (error as { context?: { status?: number; json?: () => Promise<unknown> } } | null)?.context;
  if (!ctx || typeof ctx.json !== "function") return fallo("red").error;
  let cuerpo: { code?: string; error?: string } = {};
  try {
    cuerpo = ((await ctx.json()) ?? {}) as typeof cuerpo;
  } catch {
    // Sin JSON legible: decide el status.
  }
  if (!cuerpo.code && ctx.status === 403) return fallo("sin_permiso").error;
  return traducirError({ code: cuerpo.code, message: cuerpo.error, status: ctx.status });
}

/**
 * GOZS-1781: la invitación sale por la Edge Function `invitacion-miembro` (token de un solo uso y mail).
 * La función llama a `invitar_miembro_org` con la sesión de quien invita, así la base sigue decidiendo
 * rol permitido, org y mail de otra org.
 */
export async function invitarMiembro(datos: DatosInvitacion, c?: ClienteOrg): Promise<ResultadoOrg<InvitacionEnviada>> {
  const email = datos.email.trim().toLowerCase();
  if (!EMAIL.test(email)) return fallo("invalido", "Ingresá un mail válido.");
  try {
    const db = await cliente(c);
    if (!db.functions) return fallo("red");
    const { data, error } = await db.functions.invoke(EDGE_INVITACION, {
      body: {
        accion: "enviar",
        email,
        rol: datos.rol,
        tambien_entrena: datos.rol === "HEAD_COACH" && datos.tambienEntrena,
        ...(datos.organizacionId ? { organizacion_id: datos.organizacionId } : {}),
      },
    });
    if (error) return { ok: false, error: await errorDeFuncion(error) };
    const d = (data ?? {}) as { email_enviado?: unknown; enlace?: unknown };
    const emailEnviado = d.email_enviado === true;
    return { ok: true, data: { emailEnviado, enlace: !emailEnviado && typeof d.enlace === "string" ? d.enlace : null } };
  } catch {
    return fallo("red");
  }
}

export async function listarInvitaciones(organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<InvitacionPendiente[]>> {
  const r = await llamar<Array<{ id: string; email: string; rol: RolInvitable; expira_at?: string | null }> | null>(
    RPC_PENDIENTES.listarInvitaciones,
    { p_organizacion_id: organizacionId },
    c,
  );
  return r.ok
    ? { ok: true, data: (r.data ?? []).map((i) => ({ id: i.id, email: i.email, rol: i.rol, expiraAt: i.expira_at ?? null })) }
    : r;
}

export const cambiarRolMiembro = (perfilId: string, rol: RolInvitable, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.cambiarRol, { p_perfil_id: perfilId, p_rol: rol }, c);

/**
 * Habilita o quita finanzas en solo lectura a un coach. `dias` es una opción de la lista cerrada
 * (`DIAS_VE_FINANZAS`); sin `dias`, sin fecha de fin. La fecha la calcula la base.
 */
export const fijarVeFinanzas = (perfilId: string, habilitado: boolean, dias?: DiasVeFinanzas | null, c?: ClienteOrg) =>
  llamar(
    RPC_PENDIENTES.fijarVeFinanzas,
    { p_perfil_id: perfilId, p_habilitado: habilitado, ...(habilitado && dias != null ? { p_dias: dias } : {}) },
    c,
  );

export const darDeBajaMiembro = (perfilId: string, reasignarA: string | null, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.darDeBaja, { p_perfil_id: perfilId, ...(reasignarA ? { p_reasignar_a: reasignarA } : {}) }, c);

export const pedirBajaHeadCoach = (perfilId: string, c?: ClienteOrg) =>
  llamar<string>(RPC_PENDIENTES.pedirBajaHeadCoach, { p_perfil_id: perfilId }, c);

export const votarBajaHeadCoach = (pedidoId: string, aprueba: boolean, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.votarBajaHeadCoach, { p_pedido_id: pedidoId, p_aprueba: aprueba }, c);

export const cancelarPedidoBaja = (pedidoId: string, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.cancelarPedidoBaja, { p_pedido_id: pedidoId }, c);

export const bajaDirectaHeadCoach = (perfilId: string, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.bajaDirectaHeadCoach, { p_perfil_id: perfilId }, c);

export async function listarPedidosBaja(organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<PedidoBajaHeadCoach[]>> {
  type Fila = {
    id: string;
    afectado_id: string;
    solicitante_id: string;
    estado: "PENDIENTE" | "VENCIDO";
    votos: Array<{ perfil_id: string; nombre: string; aprobo: boolean }> | null;
    necesarias: number;
    vence_el: string;
  };
  const r = await llamar<Fila[] | null>(RPC_PENDIENTES.listarPedidosBaja, { p_organizacion_id: organizacionId }, c);
  if (!r.ok) return r;
  return {
    ok: true,
    data: (r.data ?? []).map((f) => ({
      id: f.id,
      afectadoId: f.afectado_id,
      solicitanteId: f.solicitante_id,
      estado: f.estado,
      votos: (f.votos ?? []).map((v) => ({ perfilId: v.perfil_id, nombre: v.nombre, aprobo: v.aprobo })),
      necesarias: f.necesarias,
      venceEl: f.vence_el,
    })),
  };
}

export async function listarAvisosAlta(c?: ClienteOrg): Promise<ResultadoOrg<AvisoAltaAlumno[]>> {
  type Fila = { id: string; coach_nombre: string; alumno_id: string; alumno_nombre: string; monto_pendiente: number | null };
  const r = await llamar<Fila[] | null>(RPC_PENDIENTES.listarAvisosAlta, {}, c);
  if (!r.ok) return r;
  return {
    ok: true,
    data: (r.data ?? []).map((f) => ({
      id: f.id,
      coachNombre: f.coach_nombre,
      alumnoId: f.alumno_id,
      alumnoNombre: f.alumno_nombre,
      montoPendiente: typeof f.monto_pendiente === "number" && f.monto_pendiente > 0 ? f.monto_pendiente : null,
    })),
  };
}

export const descartarAvisoAlta = (avisoId: string, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.descartarAvisoAlta, { p_aviso_id: avisoId }, c);

export const fijarOrgActiva = (organizacionId: string, c?: ClienteOrg) =>
  llamar(RPC_PENDIENTES.fijarOrgActiva, { p_organizacion_id: organizacionId }, c);

// ---------------------------------------------------------------------------------------------------
// GOZS-1841: panel «Plataforma» del superadmin. Todo pasa por la RLS y las RPC existentes (`es_superadmin()`
// en la base); la UI solo oculta lo que el rol no puede.
// ---------------------------------------------------------------------------------------------------

export interface OrganizacionPlataforma extends Organizacion {
  /** Head coaches y coaches activos; `null` si no se pudo contar. */
  miembros: number | null;
  headCoaches: number | null;
}

async function contarMiembros(db: ClienteOrg, organizacionId: string, roles: RolOrganizacion[]): Promise<number | null> {
  const r = await db
    .from("organizacion_miembros")
    .select("id", { count: "exact", head: true })
    .eq("organizacion_id", organizacionId)
    .eq("estado", "ACTIVO")
    .in("rol", roles);
  return r.error ? null : ((r.count as number | null) ?? 0);
}

/** Organizaciones con conteos de equipo, head coaches y alumnos (la RLS deja al superadmin leer todas). */
export async function listarOrganizacionesPlataforma(c?: ClienteOrg): Promise<ResultadoOrg<OrganizacionPlataforma[]>> {
  try {
    const db = await cliente(c);
    const { data, error } = await db.from("organizaciones").select("id, nombre, slug").is("deleted_at", null).order("nombre");
    if (error) return { ok: false, error: traducirError(error) };
    const filas = (data ?? []) as Array<{ id: string; nombre: string; slug: string }>;
    const conteos = await Promise.all(
      filas.map((o) =>
        Promise.all([
          contarMiembros(db, o.id, ["HEAD_COACH", "COACH"]),
          contarMiembros(db, o.id, ["HEAD_COACH"]),
          contarMiembros(db, o.id, ["ALUMNO"]),
        ]),
      ),
    );
    return {
      ok: true,
      data: filas.map((o, i) => {
        const [miembros = null, headCoaches = null, alumnos = null] = conteos[i] ?? [];
        return { ...o, miembros, headCoaches, alumnos };
      }),
    };
  } catch {
    return fallo("red");
  }
}

/** Alta con slug elegido (spec §3.1). La base valida superadmin, nombre y slug otra vez. */
export async function crearOrganizacionConSlug(nombre: string, slug: string, c?: ClienteOrg): Promise<ResultadoOrg<string>> {
  const limpio = nombre.trim();
  const s = slug.trim();
  if (!limpio) return fallo("invalido", "El nombre es obligatorio.");
  if (!s) return fallo("invalido", "El slug es obligatorio.");
  try {
    const { data, error } = await (await cliente(c)).rpc("crear_organizacion", { p_nombre: limpio, p_slug: s });
    if (error) {
      if (error.code === "23505") {
        const msg = (error.message ?? "").toLowerCase();
        return fallo("nombre_existente", msg.includes("slug") ? "Ya existe una organización con ese slug" : MENSAJES.nombre_existente);
      }
      if (error.code === "22023" && (error.message ?? "").toLowerCase().includes("slug")) {
        return fallo("invalido", "Solo minúsculas, números y guiones");
      }
      return { ok: false, error: traducirError(error) };
    }
    return { ok: true, data: data as string };
  } catch {
    return fallo("red");
  }
}

export interface PersonaPlataforma {
  perfilId: string;
  nombre: string;
  email: string | null;
  rol: RolOrganizacion;
  organizacionId: string;
}

/**
 * Personas de la organización activa del superadmin (la RLS de `perfiles` ya acota a esa org; spec §6.2,
 * decisión: solo la activa). Nombre o mail, hasta 20 resultados.
 */
export async function buscarPersonas(texto: string, c?: ClienteOrg): Promise<ResultadoOrg<PersonaPlataforma[]>> {
  const q = texto
    .trim()
    .replace(/[%_*,()\\"']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (q.length < 2) return { ok: true, data: [] };
  try {
    const db = await cliente(c);
    const { data, error } = await db
      .from("perfiles")
      .select("id, nombre_completo, email")
      .or(`nombre_completo.ilike.%${q}%,email.ilike.%${q}%`)
      .order("nombre_completo")
      .limit(20);
    if (error) return { ok: false, error: traducirError(error) };
    const perfiles = (data ?? []) as Array<{ id: string; nombre_completo: string | null; email: string | null }>;
    if (perfiles.length === 0) return { ok: true, data: [] };
    const m = await db
      .from("organizacion_miembros")
      .select("perfil_id, rol, organizacion_id")
      .eq("estado", "ACTIVO")
      .in(
        "perfil_id",
        perfiles.map((p) => p.id),
      );
    if (m.error) return { ok: false, error: traducirError(m.error) };
    const porPerfil = new Map(
      ((m.data ?? []) as Array<{ perfil_id: string; rol: RolOrganizacion; organizacion_id: string }>).map((f) => [f.perfil_id, f]),
    );
    return {
      ok: true,
      data: perfiles.flatMap((p) => {
        const mm = porPerfil.get(p.id);
        if (!mm) return [];
        return [{ perfilId: p.id, nombre: p.nombre_completo?.trim() || p.email || "Sin nombre", email: p.email, rol: mm.rol, organizacionId: mm.organizacion_id }];
      }),
    };
  } catch {
    return fallo("red");
  }
}

/** Mover a una persona de organización (spec §3.2), con los errores de la RPC en texto claro. */
export async function moverPersona(perfilId: string, organizacionId: string, c?: ClienteOrg): Promise<ResultadoOrg<true>> {
  try {
    const { error } = await (await cliente(c)).rpc("mover_persona_org", { p_perfil_id: perfilId, p_organizacion_id: organizacionId });
    if (!error) return { ok: true, data: true };
    const msg = (error.message ?? "").toLowerCase();
    if (msg.includes("head coach")) {
      return fallo("invalido", "Esa organización necesita al menos un head coach. Invitá o ascendé a otra persona antes.");
    }
    if (msg.includes("ya está en esa organiz")) return fallo("invalido", "Ya está en esa organización");
    if (msg.includes("elegí primero")) return fallo("invalido", "Elegí primero la organización de la persona.");
    if (error.code === "42501") return fallo("sin_permiso", "Solo el superadmin puede mover personas");
    return { ok: false, error: traducirError(error) };
  } catch {
    return fallo("red");
  }
}
