import { EjerciciosStudio } from "@/components/coach/secciones/ejercicios-studio";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/ejercicios") };

// GOZS-1501: pestaña Ejercicios (biblioteca filtrada por patrón y enfoque, paginada en el servidor).
export default function StudioEjerciciosPage() {
  return <EjerciciosStudio />;
}
