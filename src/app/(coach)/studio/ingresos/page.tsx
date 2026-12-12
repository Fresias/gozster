import { IngresosStudio } from "@/components/coach/secciones/ingresos-studio";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Flujo de facturación y cobranza | Coach Studio GOZSter",
  description: "Flujo de lo que facturás, lo que cobrás y lo que está vencido.",
};

// GOZS-1408: los KPIs los lee el navegador; el HTML no espera `obtener_kpis_negocio`.
export default function StudioIngresosPage() {
  return <IngresosStudio />;
}
