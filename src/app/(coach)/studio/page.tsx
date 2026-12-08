import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { fetchAlumnosEstancados, fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";

export const dynamic = "force-dynamic";

export default async function CoachStudioPage({
  searchParams,
}: {
  searchParams?: Promise<{ estado?: string }>;
}) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const initialEstado = resolvedParams?.estado;

  // Cliente de servidor autenticado: PostgREST recibe el JWT del entrenador y RLS
  // devuelve únicamente a sus alumnos y rutinas asignados.
  const supabase = await createClient();
  // GOZS-1276: identidad y rol salen del JWT (getClaims + app_metadata.rol), sin viaje a Auth.
  const { userId: authUserId, rolClaim: rolDelClaim } = await resolverIdentidadStudio(supabase);

  // Con rol en el claim, perfil propio (nombre), dataset y estancados salen juntos: el dataset hace
  // perfiles de alumnos → 9 lecturas en paralelo (2 tandas). Sin claim se lee perfiles.rol antes.
  const perfilPromise = authUserId
    ? Promise.resolve(
        supabase.from("perfiles").select("rol, nombre_completo").eq("id", authUserId).maybeSingle(),
      ).then((r) => r.data as { rol?: string | null; nombre_completo?: string | null } | null)
    : Promise.resolve(null);

  // Inicio no usa el árbol días → ejercicios en el primer render: lo completa el cliente después.
  const datasetPromise = rolDelClaim
    ? fetchLiveDatasetFromSupabase(supabase, { userId: authUserId, userRol: rolDelClaim, incluirArbolRutinas: false })
    : perfilPromise.then((perfil) =>
        fetchLiveDatasetFromSupabase(supabase, {
          userId: authUserId,
          userRol: perfil?.rol ?? null,
          incluirArbolRutinas: false,
        }),
      );

  const [perfil, initialDataset, estancados] = await Promise.all([
    perfilPromise,
    datasetPromise,
    fetchAlumnosEstancados(supabase),
  ]);

  // El rol sale de perfiles.rol (o de su copia en el JWT); sin perfil se degrada a ENTRENADOR.
  const userRole: string = perfil?.rol || rolDelClaim || "ENTRENADOR";
  const coachName = perfil?.nombre_completo ?? "";

  return (
    <CoachStudioView
      coachName={coachName}
      initialDataset={initialDataset}
      estancados={estancados}
      userRole={userRole}
      userId={authUserId}
      initialEstado={initialEstado}
    />
  );
}
