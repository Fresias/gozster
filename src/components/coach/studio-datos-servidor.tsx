import * as React from "react";
import { mapearSyncStudioRpc, syncStudioDesdeSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { armarSemillaDirectorio } from "@/components/coach/alumnos-directorio-servidor";

/**
 * GOZS-1299 / ADR-007 T05b (GOZS-1543): el arranque transitorio de Studio usa únicamente la RPC
 * incremental `public.sync_studio(p_versiones DEFAULT NULL)`, trayendo solo el núcleo chico
 * (`perfil`, `staff`, `planes_membresia`, `contadores`, `directorio_p1`). Cobros, Auditoría,
 * Ranking, Rutinas y el árbol de días se cargan bajo demanda en cada pestaña/acción.
 */
export async function cargarDatosStudio(): Promise<DatosStudio> {
  // Cliente de servidor autenticado: PostgREST recibe el JWT del entrenador y RLS (SECURITY INVOKER)
  // devuelve únicamente los bloques autorizados para su rol.
  const supabase = await createClient({ medir: "dataset" });
  // GOZS-1276: identidad desde el JWT (getClaims), sin viaje a Auth cuando hay claims locales.
  // Si falta `app_metadata.rol`, `sync_studio` resuelve `perfiles.rol` y `nombre_completo` en el mismo viaje.
  const { userId, rolClaim } = await resolverIdentidadStudio(supabase);

  if (!userId) {
    const vacio = mapearSyncStudioRpc(null, {
      currentUserId: null,
      currentUserRol: rolClaim,
    });
    return {
      userRole: rolClaim || "ENTRENADOR",
      coachName: "",
      userId: null,
      dataset: vacio.dataset,
      semillaDirectorio: null,
    };
  }

  const sync = await syncStudioDesdeSupabase(supabase, {
    versiones: null,
    currentUserId: userId,
    currentUserRol: rolClaim,
  });

  const resolvedUserId = sync.userId || userId;
  const userRole = sync.userRole || rolClaim || "ENTRENADOR";
  const coachName = sync.coachName;

  const semillaDirectorio =
    !sync.ok || userRole.toUpperCase() === "ALUMNO"
      ? null
      : armarSemillaDirectorio(resolvedUserId, sync.directorioP1, sync.contadores);

  return {
    userRole,
    coachName,
    userId: resolvedUserId,
    dataset: sync.dataset,
    semillaDirectorio,
  };
}

/**
 * No se espera acá: la promesa viaja al cliente y la esperan (con el esqueleto) solo las secciones que
 * usan el dataset. Un límite de carga por encima de la página lo volvería a mostrar al navegar cuando
 * la respuesta tarda (esqueleto → página: dos transiciones); sin él, la navegación conserva la página.
 */
export function StudioDatos({ children }: { children: React.ReactNode }) {
  return (
    <StudioDatosProvider datos={cargarDatosStudio()} catalogoAparte>
      {children}
    </StudioDatosProvider>
  );
}
