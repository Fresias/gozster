import { DashboardStudio } from "@/components/coach/secciones/dashboard-studio";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";

export const dynamic = "force-dynamic";

// GOZS-1299: dataset y estancados vienen del layout; acá solo los KPIs del negocio (una RPC).
export default async function CoachDashboardPage() {
  const supabase = await createClient();
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const userRole: string = (await resolverRolStudio(supabase, identidad)) ?? "ENTRENADOR";

  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  let errorKpis: string | null = null;
  try {
    const liveKpis = await obtenerKpisNegocio(supabase, { rol: userRole });
    if (liveKpis) {
      kpis = liveKpis;
    }
  } catch {
    // Sin fallback a datos sintéticos: KPIs en ceros + aviso sin error crudo (GOZS-912)
    errorKpis = "No pudimos cargar los KPIs del negocio.";
  }

  return <DashboardStudio kpis={kpis} errorKpis={errorKpis} />;
}
