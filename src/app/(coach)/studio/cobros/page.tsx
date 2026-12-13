import { CobrosStudio } from "@/components/coach/secciones/cobros-studio";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import { fetchPagosCobros } from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import { ConDatos } from "@/components/coach/secciones/base";

// GOZS-1444: el armazón se prerenderiza; la consulta (cookies vía createClient) va bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function CobrosPage() {
  return (
    <ConDatos>
      <CobrosConDatos />
    </ConDatos>
  );
}

// GOZS-1408: cobros, contrataciones, planes, actividades y alumnos ya vienen hidratados del layout.
// Acá solo se leen los pagos (acotados) y los KPIs del negocio, en paralelo.
async function CobrosConDatos() {
  const supabase = await createClient({ medir: "cobros" });
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const userRole: string = (await resolverRolStudio(supabase, identidad)) ?? "ENTRENADOR";

  let pagos: Pago[] = [];
  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  const errores: string[] = [];
  const mensaje = (e: unknown) => (e instanceof Error ? e.message : "error de red");

  if (identidad.userId) {
    const [pagosRes, kpisRes] = await Promise.all([
      fetchPagosCobros(supabase).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los pagos: ${mensaje(e)}`);
        return pagos;
      }),
      obtenerKpisNegocio(supabase, { rol: userRole }).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los indicadores: ${mensaje(e)}`);
        return kpis;
      }),
    ]);
    pagos = pagosRes;
    kpis = kpisRes;
  }

  return (
    <CobrosStudio
      pagos={pagos}
      kpis={kpis}
      currentUserId={identidad.userId}
      userRole={userRole}
      initialError={errores.length > 0 ? `${errores.join(". ")}.` : null}
    />
  );
}
