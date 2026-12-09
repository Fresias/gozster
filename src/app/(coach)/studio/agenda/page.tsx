import { ClassAgenda } from "@/components/coach/class-agenda";
import { createClient } from "@/lib/supabase/server";
import { claseTocaRango, inicioMinimoClases, rangoAgendaMes } from "@/lib/clases";
import { fetchAlumnosParaAgenda } from "@/services/alumnos-service";
import type { ProfesorClaseInfo, ReservaAgenda } from "@/store/use-clases-store";
import type { Clase, Perfil } from "@/types/database.types";

export const dynamic = "force-dynamic";

const ROLES_VALIDOS = new Set(["ADMIN", "ENTRENADOR", "ALUMNO"]);

export default async function StudioAgendaPage() {
  const supabase = await createClient();
  const authUser = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
  const user = authUser?.data?.user ?? null;

  // Una sola lectura de la agenda, acotada a la grilla del mes en curso; el navegador no la repite.
  const rango = rangoAgendaMes();
  const desdeIso = inicioMinimoClases(rango).toISOString();
  const hastaIso = rango.hasta.toISOString();
  let initialClases: Clase[] = [];
  let initialReservas: ReservaAgenda[] = [];
  const initialProfesoresPorClase: Record<string, ProfesorClaseInfo[]> = {};
  let alumnosDisponibles: Perfil[] = [];
  let initialError: string | null = null;

  if (user) {
    const rawRol = (user.app_metadata as Record<string, unknown> | undefined)?.rol;
    const normalizedRol = typeof rawRol === "string" ? rawRol.trim().toUpperCase() : "";
    const authOptions = ROLES_VALIDOS.has(normalizedRol)
      ? { userId: user.id, userRol: normalizedRol }
      : { userId: user.id };

    const [clasesRes, reservasRes, profesoresRes, dataset] = await Promise.all([
      supabase
        .from("clases")
        .select("*")
        .gte("inicio", desdeIso)
        .lt("inicio", hastaIso)
        .order("inicio", { ascending: true }),
      supabase
        .from("reservas")
        .select("*, perfiles(nombre_completo), clases!inner(inicio)")
        .gte("clases.inicio", desdeIso)
        .lt("clases.inicio", hastaIso)
        .order("created_at", { ascending: true }),
      supabase
        .from("clases_profesores")
        .select("clase_id, profesor_id, perfiles(nombre_completo), clases!inner(inicio)")
        .gte("clases.inicio", desdeIso)
        .lt("clases.inicio", hastaIso),
      fetchAlumnosParaAgenda(supabase, authOptions).catch((e: unknown) => {
        initialError = `No se pudieron cargar los alumnos: ${e instanceof Error ? e.message : "error de red"}.`;
        return { alumnos: alumnosDisponibles, datasetError: null };
      }),
    ]);

    const fallo = clasesRes.error ?? reservasRes.error ?? profesoresRes.error;
    if (fallo) {
      initialError = `No se pudo cargar la agenda: ${fallo.message}.`;
    } else if (dataset.datasetError && !initialError) {
      initialError = dataset.datasetError;
    }

    alumnosDisponibles = dataset.alumnos;
    if (!clasesRes.error && Array.isArray(clasesRes.data)) {
      initialClases = (clasesRes.data as Clase[]).filter((c) => claseTocaRango(c, rango));
    }
    if (!reservasRes.error && Array.isArray(reservasRes.data)) {
      const alumnosMap = new Map(dataset.alumnos.map((a) => [a.id, a.nombre_completo]));
      initialReservas = (reservasRes.data as any[])
        .filter((r) => r.estado !== "CANCELADO" && initialClases.some((c) => c.id === r.clase_id))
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
    if (!profesoresRes.error && Array.isArray(profesoresRes.data)) {
      for (const row of profesoresRes.data as any[]) {
        if (!row?.clase_id || !row?.profesor_id) continue;
        const perfilJoin = Array.isArray(row.perfiles) ? row.perfiles[0] : row.perfiles;
        const nombre =
          perfilJoin && typeof perfilJoin.nombre_completo === "string" && perfilJoin.nombre_completo.trim()
            ? perfilJoin.nombre_completo.trim()
            : "Entrenador asignado";
        const lista = initialProfesoresPorClase[row.clase_id] ?? [];
        if (!lista.some((p) => p.id === row.profesor_id)) {
          lista.push({ id: row.profesor_id, nombre_completo: nombre });
        }
        initialProfesoresPorClase[row.clase_id] = lista;
      }
    }
  }

  return (
    <ClassAgenda
      isLiveMode={true}
      initialClases={initialClases}
      initialRango={{ desde: rango.desde.toISOString(), hasta: rango.hasta.toISOString() }}
      initialReservas={initialReservas}
      initialProfesoresPorClase={initialProfesoresPorClase}
      alumnosDisponibles={alumnosDisponibles}
      initialError={initialError}
    />
  );
}
