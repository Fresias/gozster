import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { AuditoriaStudio } from "@/components/coach/secciones/auditoria-studio";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = { title: TITULOS_STUDIO["/studio/auditoria"] };

// GOZS-1559: entre Inicio, Agenda, Rutinas, Cobros y Auditoría el armazón cambia de pestaña sin el
// servidor (`SeccionCliente`).
// GOZS-1554 (ADR-007 T06b): la página es armazón estático. El filtro (`?entidad=&accion=`) y la primera
// página del historial los lee el navegador, así que al volver la ruta sale de la caché del router, sin `_rsc`.
export default function StudioAuditoriaPage() {
  return (
    <SeccionCliente ruta="/studio/auditoria">
      <AuditoriaStudio />
    </SeccionCliente>
  );
}
