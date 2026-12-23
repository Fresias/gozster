import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { CobrosStudioCliente } from "@/components/coach/secciones/cobros-studio";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/cobros") };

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
