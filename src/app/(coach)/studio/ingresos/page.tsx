import { IngresosStudio } from "@/components/coach/secciones/ingresos-studio";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = {
  title: TITULOS_STUDIO["/studio/ingresos"],
  description: "Flujo de facturación y cobranza: lo que facturás, lo que cobrás y lo que está vencido.",
};

// GOZS-1408: los KPIs los lee el navegador; el HTML no espera `obtener_kpis_negocio`.
export default function StudioIngresosPage() {
  return <IngresosStudio />;
}
