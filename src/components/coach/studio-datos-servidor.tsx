import * as React from "react";
import { fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import { StudioDatosProvider, type DatosStudio } from "@/components/coach/studio-datos";
import { cargarPrimeraPaginaAlumnos } from "@/components/coach/alumnos-directorio-servidor";

/**
 * GOZS-1299: el dataset de Studio se pide una sola vez, en el layout. El layout no se vuelve a
 * renderizar al cambiar de sección (solo con `router.refresh()` o una carga completa), así que
 * Inicio, Métricas, Rutinas y Agenda ya no repiten las ~13 lecturas en cada navegación.
 */
export async function cargarDatosStudio(): Promise<DatosStudio> {
  // Cliente de servidor autenticado: PostgREST recibe el JWT del entrenador y RLS
  // devuelve únicamente a sus alumnos y rutinas asignados.
  const supabase = await createClient({ medir: "dataset" });
  // GOZS-1276: identidad y rol salen del JWT (getClaims + app_metadata.rol), sin viaje a Auth.
  const { userId, rolClaim } = await resolverIdentidadStudio(supabase);

  // Con rol en el claim, perfil propio (nombre) y dataset salen juntos.
  // Sin claim se lee perfiles.rol antes del dataset.
  // GOZS-1437: estancados ya no va acá. `obtener_alumnos_estancados` recorre todas las series y la
  // esperaba cada carga de Studio; la piden Inicio y Dashboard desde el navegador (`useAlumnosEstancados`).
  const perfilPromise = userId
    ? Promise.resolve(
        supabase.from("perfiles").select("rol, nombre_completo").eq("id", userId).maybeSingle(),
      ).then((r) => r.data as { rol?: string | null; nombre_completo?: string | null } | null)
    : Promise.resolve(null);

  // El árbol días → ejercicios y el catálogo de ejercicios los completa el cliente una vez después
  // del primer render: el catálogo (más de 800 filas) era el 85 % de cada documento de Studio.
  const sinArbolNiCatalogo = { incluirArbolRutinas: false, incluirCatalogo: false } as const;
  const datasetPromise = rolClaim
    ? fetchLiveDatasetFromSupabase(supabase, { userId, userRol: rolClaim, ...sinArbolNiCatalogo })
    : perfilPromise.then((perfil) =>
        fetchLiveDatasetFromSupabase(supabase, {
          userId,
          userRol: perfil?.rol ?? null,
          ...sinArbolNiCatalogo,
        }),
      );

  // GOZS-1445 (T-21a): la primera página del directorio sale en paralelo con el dataset (mismo viaje).
  const semillaPromise = rolClaim === "ALUMNO" ? Promise.resolve(null) : cargarPrimeraPaginaAlumnos(supabase, userId);

  const [perfil, dataset, semillaDirectorio] = await Promise.all([perfilPromise, datasetPromise, semillaPromise]);

  return {
    // El rol sale de perfiles.rol (o de su copia en el JWT); sin perfil se degrada a ENTRENADOR.
    userRole: perfil?.rol || rolClaim || "ENTRENADOR",
    coachName: perfil?.nombre_completo ?? "",
    userId,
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
