import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { CobrosStudioCliente } from "@/components/coach/secciones/cobros-studio";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = { title: TITULOS_STUDIO["/studio/cobros"] };

// GOZS-1559: entre Inicio, Agenda, Rutinas, Cobros y Auditoría el armazón cambia de pestaña sin el
// servidor (`SeccionCliente`).
// GOZS-1554 (ADR-007 T06b): la página es armazón estático. Pagos y KPIs los lee el navegador
// (`CobrosStudioCliente`), así que al volver a Cobros la ruta sale de la caché del router, sin `_rsc`.
export default function CobrosPage() {
  return (
    <SeccionCliente ruta="/studio/cobros">
      <CobrosStudioCliente />
    </SeccionCliente>
  );
}
