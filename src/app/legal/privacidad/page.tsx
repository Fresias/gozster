import * as React from "react";
import type { Metadata } from "next";
import Link from "next/link";
import {
  CONSENT_VERSION,
  CONSENTIMIENTO_LEYENDA_AAIP,
  CONSENTIMIENTO_SECCIONES,
  CONSENTIMIENTO_TITULO,
} from "@/lib/legal/consentimiento-datos";

export const metadata: Metadata = {
  title: "Privacidad y consentimiento de datos — GOZSter",
  description:
    "Información sobre el tratamiento de datos personales y datos sensibles de salud en GOZSter conforme a la Ley N° 25.326.",
};

export default function PrivacidadPage() {
  return (
    <main className="min-h-dvh bg-background pt-[env(safe-area-inset-top,0px)] text-foreground">
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-5 py-10 sm:px-8 sm:py-14">
        <header className="flex flex-col gap-2 border-b border-border pb-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              GOZSter · Legal
            </span>
            <span
              className="rounded-full border border-border bg-muted/50 px-2.5 py-0.5 font-mono text-xs text-muted-foreground"
              data-testid="privacidad-consent-version"
            >
              Versión {CONSENT_VERSION}
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
            {CONSENTIMIENTO_TITULO}
          </h1>
          <p className="text-sm text-muted-foreground">
            Ley N° 25.326 de Protección de Datos Personales · Disposición AAIP 10/2008
          </p>
        </header>

        <article className="flex flex-col gap-4 text-sm leading-relaxed sm:text-base">
          {CONSENTIMIENTO_SECCIONES.map((seccion) => (
            <p key={seccion.id} className="m-0">
              <strong className="font-semibold text-foreground">{seccion.titulo}:</strong>{" "}
              {seccion.fragmentos.map((frag, idx) =>
                frag.enfasis ? (
                  <strong key={idx} className="font-semibold text-foreground">
                    {frag.texto}
                  </strong>
                ) : (
                  <span key={idx}>{frag.texto}</span>
                ),
              )}
            </p>
          ))}

          <blockquote
            className="mt-2 rounded-xl border border-border bg-muted/40 p-4 text-xs italic leading-relaxed text-muted-foreground sm:text-sm"
            data-testid="privacidad-leyenda-aaip"
          >
            {CONSENTIMIENTO_LEYENDA_AAIP}
          </blockquote>
        </article>

        <footer className="flex flex-wrap items-center gap-4 border-t border-border pt-5 text-sm">
          <Link
            href="/athlete"
            className="inline-flex min-h-12 items-center font-medium text-foreground underline underline-offset-4 hover:opacity-80"
          >
            Ir a Athlete App
          </Link>
          <Link
            href="/login"
            className="inline-flex min-h-12 items-center text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            Iniciar sesión
          </Link>
        </footer>
      </div>
    </main>
  );
}
