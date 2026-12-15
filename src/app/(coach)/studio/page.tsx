import { InicioStudio } from "@/components/coach/secciones/inicio-studio";

// GOZS-1299: el dataset, el perfil y los estancados los trae el layout una sola vez
// (`cargarDatosStudio`); esta página no lee la base.
// GOZS-1444: tampoco lee `searchParams` en el servidor. `?estado=` lo lee `CoachStudioView` con
// `useSearchParams`, dentro del límite de carga de `InicioStudio`: la página entera es armazón
// prerenderizado y al volver a Inicio no hay un pedido al servidor que la reemplace.
export default function CoachStudioPage() {
  return <InicioStudio />;
}
