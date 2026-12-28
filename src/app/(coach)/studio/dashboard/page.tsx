import { DashboardStudio } from "@/components/coach/secciones/dashboard-studio";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/dashboard") };

// GOZS-1299: dataset y estancados vienen del layout.
// GOZS-1408: los KPIs del negocio los lee el navegador; el HTML no espera `obtener_kpis_negocio`.
export default function CoachDashboardPage() {
  return <DashboardStudio />;
}
