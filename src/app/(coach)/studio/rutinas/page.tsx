import { RutinasStudio } from "@/components/coach/secciones/rutinas-studio";

// GOZS-1299: lee el dataset del layout; el árbol plan → días → ejercicios lo completa el cliente
// una vez (`cargarArbolRutinas`) y la Biblioteca escribe en el store compartido.
export default function StudioRutinasPage() {
  return <RutinasStudio />;
}
