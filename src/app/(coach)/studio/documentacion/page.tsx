import { DocumentacionView } from "@/components/coach/documentacion/documentacion-view";
import { TITULOS_STUDIO } from "@/lib/titulos-studio";

export const metadata = { title: TITULOS_STUDIO["/studio/documentacion"] };

export default function StudioDocumentacionPage() {
  return <DocumentacionView />;
}
