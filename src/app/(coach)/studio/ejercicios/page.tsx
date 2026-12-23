import { EjerciciosStudio } from "@/components/coach/secciones/ejercicios-studio";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = { title: TITULOS_STUDIO["/studio/ejercicios"] };

// GOZS-1501: pestaña Ejercicios (biblioteca filtrada por patrón y enfoque, paginada en el servidor).
export default function StudioEjerciciosPage() {
  return <EjerciciosStudio />;
}
