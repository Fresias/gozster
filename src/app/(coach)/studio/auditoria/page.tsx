import { AuditoriaStudio } from "@/components/coach/secciones/auditoria-studio";

// GOZS-1554 (ADR-007 T06b): la página es armazón estático. El filtro (`?entidad=&accion=`) y la primera
// página del historial los lee el navegador, así que al volver la ruta sale de la caché del router, sin `_rsc`.
export default function StudioAuditoriaPage() {
  return <AuditoriaStudio />;
}
