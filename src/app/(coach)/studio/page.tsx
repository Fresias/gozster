import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { InicioStudio } from "@/components/coach/secciones/inicio-studio";
import { tituloPestanaStudio } from "@/lib/secciones-studio";

// La plantilla del layout no alcanza a la página de su mismo segmento: acá va el título entero.
export const metadata = { title: { absolute: tituloPestanaStudio("/studio") } };

// GOZS-1559: entre Inicio, Agenda, Rutinas, Cobros y Auditoría el armazón cambia de pestaña sin el
// servidor (`SeccionCliente`).
// GOZS-1299: el dataset, el perfil y los estancados los trae el layout una sola vez
// (`cargarDatosStudio`); esta página no lee la base.
// GOZS-1444: tampoco lee `searchParams` en el servidor. `?estado=` lo lee `CoachStudioView` con
// `useSearchParams`, dentro del límite de carga de `InicioStudio`: la página entera es armazón
// prerenderizado y al volver a Inicio no hay un pedido al servidor que la reemplace.
export default function CoachStudioPage() {
  return (
    <SeccionCliente ruta="/studio">
      <InicioStudio />
    </SeccionCliente>
  );
}
