import { GestionAlumnosStudio } from "@/components/coach/secciones/alumnos-studio";

// GOZS-1502: Gestión de alumnos. El armazón se prerenderiza; los filtros (`?estado=&pago=&modalidad=&q=`)
// los lee el componente con `useSearchParams` y las páginas salen de `vista_alumnos` en el navegador.
export default function StudioAlumnosPage() {
  return <GestionAlumnosStudio />;
}
