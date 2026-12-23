import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = { title: TITULOS_STUDIO["/studio/rutinas"] };

// GOZS-1559: entre Inicio, Agenda, Rutinas, Cobros y Auditoría el armazón cambia de pestaña sin el
// servidor (`SeccionCliente`).
// GOZS-1299: lee el dataset del layout; el árbol plan → días → ejercicios lo completa el cliente
// una vez (`cargarArbolRutinas`) y la Biblioteca escribe en el store compartido.
export default function StudioRutinasPage() {
  return (
    <SeccionCliente ruta="/studio/rutinas">
      <RutinasStudio />
    </SeccionCliente>
  );
}
