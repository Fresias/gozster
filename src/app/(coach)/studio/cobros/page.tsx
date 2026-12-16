import { CobrosStudio } from "@/components/coach/secciones/cobros-studio";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";
import { fetchPaginaPagos, periodoPagosCobros, type CursorPagos } from "@/services/cobros-service";
import type { Pago } from "@/types/database.types";
import { ConDatosServidor } from "@/components/coach/secciones/base";

// GOZS-1444: el armazón se prerenderiza; la consulta (cookies vía createClient) va bajo `<ConDatos>`:
// límite de carga en la primera carga (el esqueleto va en el armazón); al navegar se conserva la página.
export default function CobrosPage() {
  return (
    <ConDatosServidor>
      <CobrosConDatos />
    </ConDatosServidor>
  );
}

// GOZS-1408: cobros, contrataciones, planes, actividades y alumnos ya vienen hidratados del layout.
// Acá solo se leen los pagos y los KPIs del negocio, en paralelo.
// GOZS-1446 (T-21b): de los pagos baja solo la primera página del período (`vista_pagos`, keyset); el
// navegador pide las siguientes con el cursor y las suma al store de Cobros.
async function CobrosConDatos() {
  const supabase = await createClient({ medir: "cobros" });
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const userRole: string = (await resolverRolStudio(supabase, identidad)) ?? "ENTRENADOR";

  const periodoPagos = periodoPagosCobros();
  let pagos: Pago[] = [];
  let cursorPagos: CursorPagos | null = null;
  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  const errores: string[] = [];
  const mensaje = (e: unknown) => (e instanceof Error ? e.message : "error de red");

  if (identidad.userId) {
    const [pagosRes, kpisRes] = await Promise.all([
      fetchPaginaPagos(supabase, periodoPagos).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los pagos: ${mensaje(e)}`);
        return { filas: pagos, cursor: null };
      }),
      obtenerKpisNegocio(supabase, { rol: userRole }).catch((e: unknown) => {
        errores.push(`No se pudieron cargar los indicadores: ${mensaje(e)}`);
        return kpis;
      }),
    ]);
    pagos = pagosRes.filas;
    cursorPagos = pagosRes.cursor;
    kpis = kpisRes;
  }

  return (
    <CobrosStudio
      pagos={pagos}
      cursorPagos={cursorPagos}
      periodoPagos={periodoPagos}
      kpis={kpis}
      currentUserId={identidad.userId}
      userRole={userRole}
      initialError={errores.length > 0 ? `${errores.join(". ")}.` : null}
    />
  );
}
