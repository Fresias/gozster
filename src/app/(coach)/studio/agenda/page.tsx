import { ClassAgenda } from "@/components/coach/class-agenda";
import { createClient } from "@/lib/supabase/server";
import { opcionesAuthDataset, resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import { fetchAlumnosParaAgenda } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

export const dynamic = "force-dynamic";

export default async function StudioAgendaPage() {
  const supabase = await createClient();
  const identidad = await resolverIdentidadStudio(supabase);

  let alumnosDisponibles: Perfil[] = [];
  let initialError: string | null = null;

  if (identidad.userId) {
    const authOptions = opcionesAuthDataset(identidad);

    // GOZS-1256: clases, reservas y clases_profesores las pide una sola vez el navegador, con el
    // rango visible (`cargarAgenda`). El servidor solo trae los alumnos.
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
