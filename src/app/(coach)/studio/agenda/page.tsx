import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";

// GOZS-1299: los alumnos salen del dataset del layout. GOZS-1256: clases, reservas y
// clases_profesores las pide una sola vez el navegador, con el rango visible (`cargarAgenda`).
export default function StudioAgendaPage() {
  return <AgendaStudio />;
}
