import { ClassAgenda } from "@/components/coach/class-agenda";
import { createClient } from "@/lib/supabase/server";
import { fetchAlumnosParaAgenda } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

export const dynamic = "force-dynamic";

const ROLES_VALIDOS = new Set(["ADMIN", "ENTRENADOR", "ALUMNO"]);

// GOZS-1256: clases, reservas y profesores se leen una sola vez, en el navegador, acotados al
// rango visible (ClassAgenda → cargarAgenda). El servidor solo resuelve los alumnos para anotar.
export default async function StudioAgendaPage() {
  const supabase = await createClient();
  const authUser = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const user = authUser?.data?.user ?? null;

  let alumnosDisponibles: Perfil[] = [];
  let initialError: string | null = null;

  if (user) {
    const rawRol = (user.app_metadata as Record<string, unknown> | undefined)?.rol;
    const normalizedRol = typeof rawRol === "string" ? rawRol.trim().toUpperCase() : "";
    const authOptions = ROLES_VALIDOS.has(normalizedRol)
      ? { userId: user.id, userRol: normalizedRol }
      : { userId: user.id };

    const dataset = await fetchAlumnosParaAgenda(supabase, authOptions).catch((e: unknown) => {
      initialError = `No se pudieron cargar los alumnos: ${e instanceof Error ? e.message : "error de red"}.`;
      return { alumnos: alumnosDisponibles, datasetError: null };
    });
    if (dataset.datasetError && !initialError) {
      initialError = dataset.datasetError;
    }
    alumnosDisponibles = dataset.alumnos;
  }

  return (
    <ClassAgenda
      isLiveMode={true}
      alumnosDisponibles={alumnosDisponibles}
      initialError={initialError}
    />
  );
}
