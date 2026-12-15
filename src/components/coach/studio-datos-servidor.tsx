import * as React from "react";
import { mapearDatasetStudioRpc, type DatasetStudioRpc } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { armarSemillaDirectorio } from "@/components/coach/alumnos-directorio-servidor";
import {
  FILTRO_INICIAL_DIRECTORIO,
  VISTA_ALUMNOS_LIMITE,
  filtroRpc,
  type ConteoDirectorio,
  type PaginaVistaAlumnos,
} from "@/services/vista-alumnos-service";
import type { Json } from "@/types/database.types";

interface BootstrapStudioRpc {
  user_id?: string | null;
  rol?: string | null;
  nombre_completo?: string | null;
  acceso_financiero?: boolean | null;
  dataset?: DatasetStudioRpc | null;
  directorio_p1?: PaginaVistaAlumnos | null;
  contadores?: ConteoDirectorio | null;
}

/**
 * GOZS-1299 / ADR-007 T01 (GOZS-1538): el arranque de Studio se consolida en 1 única llamada RPC
 * (`bootstrap_studio`), eliminando el fan-out anterior de 4 conexiones HTTPS en paralelo contra
 * Supabase (`rest:perfiles`, `rpc:obtener_dataset_studio`, `rpc:vista_alumnos`, `rpc:contar_alumnos`).
 * El layout no se vuelve a renderizar al cambiar de sección (solo con `router.refresh()` o una carga
 * completa), así que Inicio, Métricas, Rutinas y Agenda comparten esta única lectura.
 */
export async function cargarDatosStudio(): Promise<DatosStudio> {
  // Cliente de servidor autenticado: PostgREST recibe el JWT del entrenador y RLS (SECURITY INVOKER)
  // devuelve únicamente a sus alumnos y rutinas asignados.
  const supabase = await createClient({ medir: "dataset" });
  // GOZS-1276: identidad desde el JWT (getClaims), sin viaje a Auth cuando hay claims locales.
  // Si falta `app_metadata.rol`, no se consulta `rest:perfiles`: `bootstrap_studio` resuelve
  // `perfiles.rol` y `perfiles.nombre_completo` dentro de la misma única RPC.
  const { userId, rolClaim } = await resolverIdentidadStudio(supabase);

  if (!userId) {
    return {
      userRole: rolClaim || "ENTRENADOR",
      coachName: "",
      userId: null,
      dataset: mapearDatasetStudioRpc(null, {
        currentUserId: null,
        currentUserRol: rolClaim,
        incluirCatalogo: false,
      }),
      semillaDirectorio: null,
    };
  }

  // ADR-007 T01 (GOZS-1538): reemplaza las 4 conexiones HTTPS paralelas anteriores por 1 única RPC
  // (`bootstrap_studio`) que devuelve perfil, dataset (sin árbol ni catálogo), primera página del
  // directorio (hasta 50 filas con pestana=activos) y las 8 claves de contadores.
  // GOZS-1437: estancados sigue fuera del arranque (lo piden Inicio y Dashboard desde el navegador).
  const { data, error } = await supabase.rpc("bootstrap_studio", {
    p_limite: VISTA_ALUMNOS_LIMITE,
    p_filtro: filtroRpc(FILTRO_INICIAL_DIRECTORIO) as unknown as Json,
  });

  const payload = error ? null : (data as unknown as BootstrapStudioRpc | null);
  const resolvedUserId = payload?.user_id || userId;
  const userRole = payload?.rol || payload?.dataset?.rol || rolClaim || "ENTRENADOR";
  const coachName = payload?.nombre_completo ?? "";

  if (error || !payload || !payload.dataset || !Array.isArray(payload.dataset.alumnos)) {
    console.warn("Aviso cargando bootstrap_studio (sin datos de respaldo):", error?.message ?? "");
    return {
      userRole,
      coachName,
      userId: resolvedUserId,
      dataset: mapearDatasetStudioRpc(null, {
        currentUserId: resolvedUserId,
        currentUserRol: userRole,
        incluirCatalogo: false,
      }),
      semillaDirectorio: null,
    };
  }

  const dataset = mapearDatasetStudioRpc(payload.dataset, {
    currentUserId: resolvedUserId,
    currentUserRol: userRole,
    incluirCatalogo: false,
  });
  if (payload.acceso_financiero === true) {
    dataset.accesoFinanciero = true;
  }

  const semillaDirectorio =
    userRole.toUpperCase() === "ALUMNO"
      ? null
      : armarSemillaDirectorio(resolvedUserId, payload.directorio_p1, payload.contadores);

  return {
    userRole,
    coachName,
    userId: resolvedUserId,
    dataset,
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
