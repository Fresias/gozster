import * as React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { TextoConsentimiento } from "@/components/legal/texto-consentimiento";
import { CONSENT_VERSION } from "@/lib/consentimiento";
import { CONSENTIMIENTO_TITULO } from "@/lib/consentimiento-texto";

export const metadata: Metadata = {
  title: "Privacidad y datos personales — GOZSter",
  description: "Cómo GOZSter trata tus datos personales y de salud (Ley 25.326).",
};

/** Página pública (GOZS-1117): fuera del matcher del middleware, se ve sin sesión. */
export default function PrivacidadPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-[15px] leading-relaxed">
      <h1 className="mb-2 text-2xl font-bold">{CONSENTIMIENTO_TITULO}</h1>
      <p className="mb-6 text-sm opacity-70">Versión {CONSENT_VERSION}</p>
      <TextoConsentimiento className="flex flex-col gap-4" />
      <p className="mt-8 text-sm">
        <Link href="/" className="underline underline-offset-4">
          Volver a GOZSter
        </Link>
      </p>
    </main>
  );
}
