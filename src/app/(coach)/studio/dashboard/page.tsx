import { CoachDashboardView } from "@/components/coach/coach-dashboard-view";
import { fetchAlumnosEstancados, fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";

export const dynamic = "force-dynamic";

export default async function CoachDashboardPage() {
  const supabase = await createClient();
  const authUser = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const authUserId = authUser?.data?.user?.id ?? null;

  let userRole: string = "ENTRENADOR";
  let perfilRol: string | null = null;
  if (authUserId) {
    const { data: perfil } = await supabase
      .from("perfiles")
      .select("rol")
      .eq("id", authUserId)
      .maybeSingle();
    if (perfil?.rol) {
      userRole = perfil.rol;
      perfilRol = perfil.rol;
    }
  }

  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  let errorKpis: string | null = null;

  const [initialDataset, estancados] = await Promise.all([
    fetchLiveDatasetFromSupabase(supabase, { userId: authUserId, userRol: perfilRol }),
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
