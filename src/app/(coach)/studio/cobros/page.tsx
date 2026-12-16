import { CobrosStudioCliente } from "@/components/coach/secciones/cobros-studio";

// GOZS-1554 (ADR-007 T06b): la página es armazón estático. Pagos y KPIs los lee el navegador
// (`CobrosStudioCliente`), así que al volver a Cobros la ruta sale de la caché del router, sin `_rsc`.
export default function CobrosPage() {
  return <CobrosStudioCliente />;
}
