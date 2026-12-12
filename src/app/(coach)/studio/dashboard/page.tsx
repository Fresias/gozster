import { DashboardStudio } from "@/components/coach/secciones/dashboard-studio";

export const dynamic = "force-dynamic";

// GOZS-1299: dataset y estancados vienen del layout.
// GOZS-1408: los KPIs del negocio los lee el navegador; el HTML no espera `obtener_kpis_negocio`.
export default function CoachDashboardPage() {
  return <DashboardStudio />;
}
