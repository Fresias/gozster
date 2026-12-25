import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { AgendaStudio } from "@/components/coach/secciones/agenda-studio";
import { ConDatosServidor } from "@/components/coach/secciones/base";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/agenda") };

// GOZS-1559: entre Inicio, Agenda, Rutinas, Cobros y Auditoría el armazón cambia de pestaña sin el
// servidor (`SeccionCliente`).
// GOZS-1299: los alumnos salen del dataset del layout. GOZS-1256: clases, reservas y
// clases_profesores las pide una sola vez el navegador, con el rango visible (`cargarAgenda`).
// GOZS-1444: la grilla lee la hora (`Date.now()`) al renderizar. Bajo `<ConDatosServidor>` (límite de carga solo
// en la primera carga) el armazón trae el esqueleto y la agenda la pinta el navegador con la hora real, no
// la del build (GOZS-1598: `AgendaStudio` se saltea el servidor). La agenda no suspende: el límite no la hace esperar al dataset (GOZS-1403).
export default function StudioAgendaPage() {
  return (
    <SeccionCliente ruta="/studio/agenda">
      <ConDatosServidor>
        <AgendaStudio />
      </ConDatosServidor>
    </SeccionCliente>
  );
}
