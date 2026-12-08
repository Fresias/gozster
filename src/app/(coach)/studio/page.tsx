import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { fetchAlumnosEstancados, fetchLiveDatasetFromSupabase } from "@/services/alumnos-service";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const ROLES_VALIDOS = new Set(["ADMIN", "ENTRENADOR", "ALUMNO"]);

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
  const authUser = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const user = authUser?.data?.user ?? null;
  const authUserId = user?.id ?? null;

  // GOZS-1256: ≤ 3 tandas en fila. El rol llega en app_metadata.rol (sincronizado desde perfiles.rol,
  // GOZS-1075); con él, perfil propio, dataset y estancados salen juntos. Sin claim válido se lee
  // perfiles.rol antes del dataset, como antes.
  const rawRol = (user?.app_metadata as Record<string, unknown> | undefined)?.rol;
  const rolClaim = typeof rawRol === "string" ? rawRol.trim().toUpperCase() : "";
  const rolDelClaim = ROLES_VALIDOS.has(rolClaim) ? rolClaim : null;

  const perfilPromise = authUserId
    ? Promise.resolve(
        supabase.from("perfiles").select("rol, nombre_completo").eq("id", authUserId).maybeSingle(),
      ).then((r) => r.data as { rol?: string | null; nombre_completo?: string | null } | null)
    : Promise.resolve(null);

  const datasetPromise = rolDelClaim
    ? fetchLiveDatasetFromSupabase(supabase, { userId: authUserId, userRol: rolDelClaim })
    : perfilPromise.then((perfil) =>
        fetchLiveDatasetFromSupabase(supabase, { userId: authUserId, userRol: perfil?.rol ?? null }),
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
