// ============================================================================
// GOZS-1788: org y rol ACTIVOS de quien llama a una Edge Function.
// Se leen con el JWT del llamante (public.mi_organizacion() / public.mi_rol_org()), no de
// perfiles.rol ni de su membresía: el superadmin tiene perfiles.rol = ADMIN y membresía en GOZS,
// pero actúa como head coach de la org que eligió (superadmin_org_activa). Sin org elegida,
// mi_organizacion() es la de su membresía ACTIVO y mi_rol_org() le da HEAD_COACH (como la RLS):
// es head coach de esa org (GOZS) hasta que elija otra. Decisión del PM en GOZS-1788.
// Sin dependencias: lo importan index.ts (Deno) y los tests de Vitest (Node).
// ============================================================================

export type RolOrg = "HEAD_COACH" | "COACH" | "ALUMNO";

export interface ContextoLlamante {
  organizacion_id: string | null;
  rol_org: RolOrg | null;
}

/** perfiles.rol equivalente al rol en la org activa (el espejo de GOZS-1765). */
export function rolPerfilDeRolOrg(rol: RolOrg | null): "ADMIN" | "ENTRENADOR" | "ALUMNO" | null {
  if (rol === "HEAD_COACH") return "ADMIN";
  if (rol === "COACH") return "ENTRENADOR";
  if (rol === "ALUMNO") return "ALUMNO";
  return null;
}

type Rpc = (fn: string) => PromiseLike<{ data: unknown; error: unknown }>;

/** Lee el contexto con un cliente creado con el JWT del llamante; lanza si falla alguna RPC. */
export async function leerContextoLlamante(rpc: Rpc): Promise<ContextoLlamante> {
  const [org, rol] = await Promise.all([rpc("mi_organizacion"), rpc("mi_rol_org")]);
  if (org.error) throw org.error;
  if (rol.error) throw rol.error;
  return { organizacion_id: (org.data as string | null) ?? null, rol_org: (rol.data as RolOrg | null) ?? null };
}
