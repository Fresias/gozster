import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { fetchAlumnosEstancados, fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";

export const dynamic = "force-dynamic";

export default async function CoachDashboardPage() {
  const supabase = await createClient();
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const authUserId = identidad.userId;
  const perfilRol = await resolverRolStudio(supabase, identidad);
  const userRole: string = perfilRol ?? "ENTRENADOR";

  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  let errorKpis: string | null = null;

  const [initialDataset, estancados] = await Promise.all([
    fetchLiveDatasetFromSupabase(supabase, { userId: authUserId, userRol: perfilRol, incluirArbolRutinas: false }),
    fetchAlumnosEstancados(supabase),
    obtenerKpisNegocio(supabase, { rol: userRole })
      .then((liveKpis) => {
        if (liveKpis) {
          kpis = liveKpis;
        }
      })
      .catch(() => {
        // Sin fallback a datos sintéticos: KPIs en ceros + aviso sin error crudo (GOZS-912)
        errorKpis = "No pudimos cargar los KPIs del negocio.";
      }),
  ]);

  return (
    <CoachDashboardView
      initialDataset={initialDataset}
      estancados={estancados}
      kpis={kpis}
      errorKpis={errorKpis}
    />
  );
}
