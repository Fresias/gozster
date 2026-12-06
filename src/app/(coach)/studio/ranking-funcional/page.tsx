import { RankingFuncional } from "@/components/coach/ranking-funcional";
import { fetchAlumnosYEjerciciosParaRanking } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import type { ReservaAgenda } from "@/store/use-clases-store";
import { prsDeClasesDesdeVista } from "@/lib/ranking-prs";
import type { Clase, Ejercicio, Perfil, PrView, RankingPR } from "@/types/database.types";

export const dynamic = "force-dynamic";

const ROLES_VALIDOS = new Set(["ADMIN", "ENTRENADOR", "ALUMNO"]);

export default async function StudioRankingFuncionalPage({
  searchParams,
}: {
  searchParams?: Promise<{ claseId?: string; ejercicioId?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();
  const authUser = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const user = authUser?.data?.user ?? null;

  let alumnosDisponibles: Perfil[] = [];
  let ejerciciosDisponibles: Ejercicio[] = [];
  let clasesDisponibles: Clase[] = [];
  let reservasDisponibles: ReservaAgenda[] = [];
  let prsIniciales: RankingPR[] = [];
  let initialSyncError: string | null = null;

  if (user) {
    const rawRol = (user.app_metadata as Record<string, unknown> | undefined)?.rol;
    const normalizedRol = typeof rawRol === "string" ? rawRol.trim().toUpperCase() : "";
    const authOptions = ROLES_VALIDOS.has(normalizedRol)
      ? { userId: user.id, userRol: normalizedRol }
      : { userId: user.id };

    const [initialDataset, clasesRes, reservasRes, prsRes] = await Promise.all([
      fetchAlumnosYEjerciciosParaRanking(supabase, authOptions),
      supabase.from("clases").select("*").order("inicio", { ascending: true }),
      supabase.from("reservas").select("*, perfiles(nombre_completo)").order("created_at", { ascending: true }),
      supabase.from("v_prs").select("*"),
    ]);

    alumnosDisponibles = initialDataset.alumnos;
    ejerciciosDisponibles = initialDataset.ejercicios;

    const fallo = clasesRes.error ?? reservasRes.error ?? prsRes.error;
    if (fallo) {
      initialSyncError = `No se pudo actualizar el ranking: ${fallo.message}.`;
    } else if (initialDataset.datasetError ?? initialDataset.ejerciciosError) {
      initialSyncError = initialDataset.datasetError ?? initialDataset.ejerciciosError;
    }

    if (!clasesRes.error && Array.isArray(clasesRes.data)) {
      clasesDisponibles = clasesRes.data as Clase[];
    }
    if (!reservasRes.error && Array.isArray(reservasRes.data)) {
      const alumnosMap = new Map(alumnosDisponibles.map((a) => [a.id, a.nombre_completo]));
      reservasDisponibles = (reservasRes.data as any[])
        .filter((r) => r.estado !== "CANCELADO")
        .map((r) => {
          const perfilJoin = Array.isArray(r.perfiles) ? r.perfiles[0] : r.perfiles;
          return {
            id: r.id,
            clase_id: r.clase_id,
            alumno_id: r.alumno_id,
            estado: r.estado,
            created_at: r.created_at,
            updated_at: r.updated_at,
            alumno_nombre:
              (perfilJoin && typeof perfilJoin.nombre_completo === "string" && perfilJoin.nombre_completo) ||
              alumnosMap.get(r.alumno_id) ||
              "Alumno",
          };
        });
    }
    if (!prsRes.error && Array.isArray(prsRes.data)) {
      prsIniciales = prsDeClasesDesdeVista(prsRes.data as PrView[], reservasDisponibles);
    }
  } else {
    const initialDataset = await fetchAlumnosYEjerciciosParaRanking(supabase, {
      userId: null,
      userRol: null,
    });
    alumnosDisponibles = initialDataset.alumnos;
    ejerciciosDisponibles = initialDataset.ejercicios;
  }

  return (
    <RankingFuncional
      initialClaseId={params?.claseId}
      initialEjercicioId={params?.ejercicioId}
      alumnosDisponibles={alumnosDisponibles}
      ejerciciosDisponibles={ejerciciosDisponibles}
      clasesDisponibles={clasesDisponibles}
      reservasDisponibles={reservasDisponibles}
      prsIniciales={prsIniciales}
      isLiveMode={true}
      initialSyncError={initialSyncError}
    />
  );
}
