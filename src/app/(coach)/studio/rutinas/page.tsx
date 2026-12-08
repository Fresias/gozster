import { RutinasLibrary } from "@/components/coach/rutinas-library";
import { fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { opcionesAuthDataset, resolverIdentidadStudio } from "@/lib/supabase/studio-identity";

export const dynamic = "force-dynamic";

export default async function StudioRutinasPage() {
  const supabase = await createClient();
  // GOZS-1276: identidad del JWT; el árbol plan → días → ejercicios llega anidado en la lectura de planes.
  const identidad = await resolverIdentidadStudio(supabase);
  const initialDataset = await fetchLiveDatasetFromSupabase(supabase, opcionesAuthDataset(identidad));
  return <RutinasLibrary initialDataset={initialDataset} />;
}
