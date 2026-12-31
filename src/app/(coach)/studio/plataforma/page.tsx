import { PanelPlataforma } from "@/components/coach/plataforma/panel-plataforma";

export const metadata = { title: "Plataforma" };

// GOZS-1841: panel del superadmin. Shell estático: los datos se leen en cliente (ADR-007) y la base
// decide el acceso (`es_superadmin()` en RLS y RPC); el cliente redirige al resto a /studio.
export default function StudioPlataformaPage() {
  return <PanelPlataforma />;
}
