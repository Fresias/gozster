import { StudioSankeyView } from "@/components/coach/studio-sankey-view";
import { createClient } from "@/lib/supabase/server";
import { resolverIdentidadStudio, resolverRolStudio } from "@/lib/supabase/studio-identity";
import { crearKpisNegocioVacios, obtenerKpisNegocio, type KpisNegocio } from "@/lib/kpis-negocio";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Flujo de Facturación & Cobranza | Coach Studio GOZSter",
  description: "Visualización interactiva estilo Sankey de facturación potencial, efectividad de cobranza y mora.",
};

export default async function StudioIngresosPage() {
  const supabase = await createClient();
  // GOZS-1276: identidad y rol del JWT; perfiles.rol solo si la sesión no trae app_metadata.rol.
  const identidad = await resolverIdentidadStudio(supabase);
  const userRole: string = (await resolverRolStudio(supabase, identidad)) ?? "ENTRENADOR";

  let kpis: KpisNegocio = crearKpisNegocioVacios(userRole);
  let errorCarga: string | null = null;
  try {
    const liveKpis = await obtenerKpisNegocio(supabase, { rol: userRole });
    if (liveKpis) {
      kpis = liveKpis;
    }
  } catch {
    // KPIs quedan en cero (sin demo) y se avisa sin exponer el error crudo (GOZS-912)
    errorCarga = "No pudimos cargar los ingresos y la cobranza.";
  }

  return <StudioSankeyView kpis={kpis} isLiveMode={true} errorCarga={errorCarga} />;
}

