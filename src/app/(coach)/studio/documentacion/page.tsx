import { DocumentacionView } from "@/components/coach/documentacion/documentacion-view";
import { tituloSeccionStudio } from "@/lib/secciones-studio";

export const metadata = { title: tituloSeccionStudio("/studio/documentacion") };

export default function StudioDocumentacionPage() {
  return <DocumentacionView />;
}
