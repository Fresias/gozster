import { CobrosPanel } from "@/components/coach/cobros-panel";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { fetchCobrosDatasetFromSupabase, type CobrosSupabaseDataset } from "@/services/cobros-service";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import { puedeVerFinanzasAlumno } from "@/lib/entrenador-apoyo";
import type { Perfil } from "@/types/database.types";

export const dynamic = "force-dynamic";

export default async function CobrosPage() {
  const supabase = await createClient();
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const userRole: string = (await resolverRolStudio(supabase, identidad)) ?? "ENTRENADOR";

  let dataset: CobrosSupabaseDataset = {
    cobros: [],
    contrataciones: [],
    planesMembresia: [],
    pagos: [],
    alumnoActividades: [],
  };
  let perfiles: Array<
    Pick<
      Perfil,
      | "id"
      | "nombre_completo"
      | "email"
      | "telefono"
      | "profesor_asignado_id"
      | "profesor_apoyo_id"
      | "apoyo_acceso_financiero"
    >
  > = [];
  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  const errores: string[] = [];
  const mensaje = (e: unknown) => (e instanceof Error ? e.message : "error de red");

  if (identidad.userId) {
    const viewer = { userId: identidad.userId, rol: userRole };
    const [cobrosRes, perfilesRes, kpisRes] = await Promise.all([
      fetchCobrosDatasetFromSupabase(supabase).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los cobros: ${mensaje(e)}`);
        return dataset;
      }),
      supabase
        .from("perfiles")
        .select(
          "id, nombre_completo, email, telefono, profesor_asignado_id, profesor_apoyo_id, apoyo_acceso_financiero",
        ),
      obtenerKpisNegocio(supabase, { rol: userRole }).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los indicadores: ${mensaje(e)}`);
        return kpis;
      }),
    ]);
    dataset = cobrosRes;
    if (perfilesRes.error) {
      errores.push(`No se pudieron cargar los perfiles de alumnos: ${perfilesRes.error.message}`);
    }
    if (!perfilesRes.error && Array.isArray(perfilesRes.data)) {
      const todos = perfilesRes.data as typeof perfiles;
      perfiles = todos.filter((p) => puedeVerFinanzasAlumno(p, viewer));
    }
    if (kpisRes) {
      kpis = kpisRes;
    }
  }

  return (
    <CobrosPanel
      initialDataset={dataset}
      initialPerfiles={perfiles}
      kpis={kpis}
      isLiveMode={true}
      currentUserId={identidad.userId}
      userRole={userRole}
      initialError={errores.length > 0 ? `${errores.join(". ")}.` : null}
    />
  );
}
