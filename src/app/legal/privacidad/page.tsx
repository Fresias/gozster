import * as React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { TextoLegal } from "@/components/legal/texto-legal";

// GOZS-1117: ruta pública (fuera del matcher del middleware), prerenderizada en build.
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Privacidad y consentimiento de datos — GOZSter",
  description: "Cómo trata GOZSter tus datos personales y de salud (Ley 25.326).",
};

export default function PrivacidadPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-10 text-base leading-relaxed" data-testid="legal-privacidad">
      <TextoLegal
        className="grid gap-4"
        tituloClassName="text-2xl font-semibold leading-tight"
        parrafoClassName="m-0"
      />
      <p className="mt-8 text-sm">
        <Link href="/" className="underline">
          Volver a GOZSter
        </Link>
      </p>
    </main>
  );
}
