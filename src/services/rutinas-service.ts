import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type {
  Database,
  DiaRutina,
  EjercicioEnRutina,
  EntrenadorStaff,
  PlanCompartido,
  PlanEntrenamiento,
} from "@/types/database.types";
import { idUsuarioValidado } from "@/lib/identidad-alumno";

const MENSAJE_GENERICO = "No pudimos asignar la rutina. Intentá de nuevo.";

/**
 * Clona la rutina al alumno y archiva su ACTIVA anterior en una sola transacción
 * (RPC `asignar_rutina_a_alumno`). Devuelve el id del plan nuevo del alumno.
 * Ante un error lanza un Error con mensaje humano: el de la RPC si es de negocio (GZ010),
 * uno genérico si no, y deja el detalle técnico en `errores_app`.
 */
export async function asignarRutinaAAlumno(
  planId: string,
  alumnoId: string,
  clientParam?: SupabaseClient<Database>,
  nombre?: string,
): Promise<string> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("asignar_rutina_a_alumno", {
    p_plan_id: planId,
    p_alumno_id: alumnoId,
    ...(nombre ? { p_nombre: nombre } : {}),
  });
  if (!error && data) return data as string;

  const mensaje = error?.code === "GZ010" ? error.message : MENSAJE_GENERICO;
  // OPT-11 (c): identidad ya validada en esta carga, sin otro `GET /auth/v1/user`.
  const usuarioId = await idUsuarioValidado(client);
  if (usuarioId) {
    await client.from("errores_app").insert({
      usuario_id: usuarioId,
      contexto: "asignar_rutina",
      mensaje_humano: mensaje,
      detalle_tecnico: error ? `${error.code}: ${error.message}` : "La RPC no devolvió el plan nuevo",
      payload_resumen: { plan_id: planId, alumno_id: alumnoId },
    });
  }
  throw new Error(mensaje);
}

/**
 * Ids de las plantillas genéricas (catálogo fijo de Coach Studio) que existen en esta base
 * (RPC `plantillas_genericas_disponibles`, GOZS-1381). Ante un error devuelve `[]`: es
 * preferible no ofrecer ninguna a ofrecer una que la asignación rechace con GZ010.
 */
export async function obtenerPlantillasGenericasDisponibles(
  clientParam?: SupabaseClient<Database>,
): Promise<string[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("plantillas_genericas_disponibles");
  if (error || !Array.isArray(data)) return [];
  return data.filter((id): id is string => typeof id === "string");
}

/** OPT-07: un plan con su árbol, tal como lo devuelven las RPC de escritura de Rutinas. */
export interface PlanConArbol {
  plan: PlanEntrenamiento;
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
}

/** Otro plan del mismo alumno que tocó el guardado (la versión anterior que quedó INACTIVO). */
export type PlanTocado = Pick<PlanEntrenamiento, "id" | "estado" | "fecha_fin" | "updated_at">;

/** OPT-07: respuesta de `guardar_rutina_con_arbol` (y de `copiar_dia_a_rutina`, sin otros planes). */
export interface RutinaGuardada extends PlanConArbol {
  otrosPlanes: PlanTocado[];
  plantilla?: PlanConArbol | null;
  plantillaError?: { code: string; message: string } | null;
}

type PlanConArbolCrudo = {
  plan: PlanEntrenamiento;
  dias?: DiaRutina[] | null;
  ejercicios_en_rutina?: EjercicioEnRutina[] | null;
};

function leerPlanConArbol(crudo: PlanConArbolCrudo): PlanConArbol {
  return {
    plan: crudo.plan,
    dias: [...(crudo.dias ?? [])].sort((a, b) => a.orden - b.orden),
    ejerciciosEnRutina: [...(crudo.ejercicios_en_rutina ?? [])].sort((a, b) => a.orden - b.orden),
  };
}

/**
 * OPT-07: guarda la rutina (mismo payload que `guardar_rutina`) y devuelve en el mismo viaje el plan, su árbol
 * y los otros planes del alumno que cambiaron. Con `plantilla` clona además una plantilla del plan guardado;
 * si la plantilla falla, el plan queda guardado y el error vuelve en `plantillaError`.
 * Ante un error de la RPC lanza el error de PostgREST tal cual (código GZ010/GZ011 para el constructor).
 */
export async function guardarRutinaConArbol(
  payload: Record<string, unknown>,
  plantilla?: { nombre: string; estado?: "ACTIVO" | "BORRADOR"; tags?: string[] },
  clientParam?: SupabaseClient<Database>,
): Promise<RutinaGuardada> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("guardar_rutina_con_arbol", {
    p_payload: payload as never,
    ...(plantilla ? { p_plantilla: plantilla as never } : {}),
  });
  if (error) throw error;
  const crudo = data as unknown as PlanConArbolCrudo & {
    otros_planes?: PlanTocado[] | null;
    plantilla?: PlanConArbolCrudo | null;
    plantilla_error?: { code: string; message: string } | null;
  };
  if (!crudo?.plan) throw new Error("La RPC no devolvió la rutina guardada");
  return {
    ...leerPlanConArbol(crudo),
    otrosPlanes: crudo.otros_planes ?? [],
    ...("plantilla" in crudo ? { plantilla: crudo.plantilla?.plan ? leerPlanConArbol(crudo.plantilla) : null } : {}),
    ...(crudo.plantilla_error ? { plantillaError: crudo.plantilla_error } : {}),
  };
}

/**
 * OPT-07: agrega `dia` (forma de un elemento de `payload.dias`) al final de la rutina destino y la devuelve
 * con su árbol. Con `version` la RPC responde GZ011 si la rutina cambió en otra pestaña.
 */
export async function copiarDiaARutina(
  planDestinoId: string,
  dia: Record<string, unknown>,
  version?: string | null,
  clientParam?: SupabaseClient<Database>,
): Promise<RutinaGuardada> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("copiar_dia_a_rutina", {
    p_plan_destino_id: planDestinoId,
    p_dia: dia as never,
    ...(version ? { p_version: version } : {}),
  });
  if (error) throw error;
  const crudo = data as unknown as PlanConArbolCrudo;
  if (!crudo?.plan) throw new Error("La RPC no devolvió la rutina destino");
  return { ...leerPlanConArbol(crudo), otrosPlanes: [] };
}

/**
 * Deja el plan como único ACTIVO de su alumno en una transacción (RPC `activar_rutina`, OPT-07): archiva la
 * ACTIVA actual y activa el plan. Devuelve las filas que cambiaron (vacío si ya estaba activa).
 */
export async function activarRutina(
  plan: { id: string; alumno_id: string | null },
  clientParam?: SupabaseClient<Database>,
): Promise<PlanEntrenamiento[]> {
  if (!plan.alumno_id) throw new Error("Solo se puede activar una rutina asignada a un alumno.");
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("activar_rutina", { p_plan_id: plan.id });
  if (error) {
    // GZ010 (negocio) y 42501 (sin autoridad sobre el alumno) traen un mensaje humano de la RPC.
    const conMensaje = error.code === "GZ010" || error.code === "42501";
    throw new Error(conMensaje ? error.message : "No pudimos activar la rutina. Intentá de nuevo.");
  }
  const planes = (data as unknown as { planes?: PlanEntrenamiento[] | null } | null)?.planes;
  return Array.isArray(planes) ? planes : [];
}

/** Archiva (INACTIVO) una rutina de alumno con fecha de cierre. */
export async function archivarRutina(planId: string, clientParam?: SupabaseClient<Database>): Promise<void> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { error } = await client
    .from("planes_entrenamiento")
    .update({ estado: "INACTIVO", fecha_fin: new Date().toISOString() })
    .eq("id", planId);
  if (error) throw new Error("No pudimos archivar la rutina. Intentá de nuevo.");
}

/** Lista los entrenadores/admins activos (solo id y nombre_completo) vía RPC segura. */
export async function listarEntrenadoresStaff(
  clientParam?: SupabaseClient<Database>,
): Promise<EntrenadorStaff[]> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("listar_entrenadores_staff");
  if (error) {
    throw new Error("No pudimos cargar el listado de entrenadores. Intentá de nuevo.");
  }
  return Array.isArray(data) ? (data as EntrenadorStaff[]) : [];
}

/** Comparte una plantilla propia con un entrenador puntual persistiendo en `planes_compartidos`. */
export async function compartirPlantillaConEntrenador(
  planId: string,
  profesorId: string,
  compartidoPor?: string | null,
  clientParam?: SupabaseClient<Database>,
): Promise<PlanCompartido> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  let autorId = compartidoPor ?? null;
  if (!autorId) {
    autorId = await idUsuarioValidado(client);
  }
  if (!autorId) {
    throw new Error("Necesitás iniciar sesión para compartir una plantilla.");
  }
  if (autorId === profesorId) {
    throw new Error("No podés compartir una plantilla contigo mismo.");
  }

  const { data, error } = await client
    .from("planes_compartidos")
    .insert({
      plan_id: planId,
      profesor_id: profesorId,
      compartido_por: autorId,
    })
    .select("id, plan_id, profesor_id, compartido_por, created_at")
    .single();

  if (error || !data) {
    if (error?.code === "23505") {
      throw new Error("Esta plantilla ya está compartida con ese entrenador.");
    }
    throw new Error("No pudimos compartir la plantilla. Intentá de nuevo.");
  }
  return data as PlanCompartido;
}

/** Revoca el acceso compartido de un entrenador a una plantilla propia. */
export async function revocarPlantillaCompartida(
  planId: string,
  profesorId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<void> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { error } = await client
    .from("planes_compartidos")
    .delete()
    .eq("plan_id", planId)
    .eq("profesor_id", profesorId);

  if (error) {
    throw new Error("No pudimos revocar el acceso. Intentá de nuevo.");
  }
}

/** Duplica una plantilla (propia o compartida conmigo) como copia editable en "Mis plantillas". */
export async function duplicarPlantillaAMisPlantillas(
  planId: string,
  nuevoNombre: string,
  clientParam?: SupabaseClient<Database>,
): Promise<string> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("clonar_plan_entrenamiento", {
    p_plan_id: planId,
    p_nuevo_nombre: nuevoNombre,
  });
  if (error || !data) {
    throw new Error("No pudimos duplicar la plantilla. Intentá de nuevo.");
  }
  return data as string;
}

/**
 * Guarda una rutina existente (de alumno o plantilla) como nueva plantilla reutilizable en
 * "Mis plantillas" (`alumno_id = NULL`, `tipo = 'PLANTILLA'`) sin modificar el plan origen.
 */
export async function guardarRutinaComoPlantilla(
  planId: string,
  nuevoNombre: string,
  clientParam?: SupabaseClient<Database>,
): Promise<string> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { data, error } = await client.rpc("guardar_rutina", {
    p_payload: {
      plan_id: planId,
      como_plantilla: true,
      nombre: nuevoNombre,
      estado: "ACTIVO",
    },
  });
  if (!error && data) return data as string;

  const mensaje =
    error?.code === "GZ010"
      ? error.message
      : "No pudimos guardar la rutina como plantilla. Intentá de nuevo.";
  throw new Error(mensaje);
}

/** Elimina una plantilla propia (RLS impide borrar plantillas ajenas o compartidas). */
export async function eliminarPlantillaPropia(
  planId: string,
  clientParam?: SupabaseClient<Database>,
): Promise<void> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  const { error } = await client
    .from("planes_entrenamiento")
    .delete()
    .eq("id", planId);
  if (error) {
    throw new Error("No pudimos eliminar la plantilla. Intentá de nuevo.");
  }
}
