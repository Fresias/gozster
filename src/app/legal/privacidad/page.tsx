import type { Metadata } from "next";
import { TextoLegalConsentimiento } from "@/lib/legal/texto-legal";

export const metadata: Metadata = {
  title: "Privacidad y consentimiento — GOZSter",
};

/** Ruta pública (fuera de `/athlete` y `/studio`, por lo que el middleware de auth no la intercepta). */
export default function PrivacidadPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-8">
      <TextoLegalConsentimiento />
    </main>
  );
}
