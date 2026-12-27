import { EquipoStudio } from "@/components/coach/organizacion/equipo-studio";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/equipo") };

// GOZS-1769: Equipo (multi-org). Shell estático: los datos se leen en cliente (ADR-007).
export default function StudioEquipoPage() {
  return <EquipoStudio />;
}
