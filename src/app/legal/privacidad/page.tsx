import * as React from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Metadata } from "next";
import { CONSENT_VERSION } from "@/lib/consentimiento";

export const metadata: Metadata = { title: "Privacidad y consentimiento de datos · GOZSter" };

/** Ruta pública (fuera del matcher del middleware): renderiza el markdown estático sin librería. */
function inline(texto: string): React.ReactNode[] {
  return texto.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((parte, i) => {
    if (parte.startsWith("**")) return <strong key={i}>{parte.slice(2, -2)}</strong>;
    if (parte.startsWith("*") && parte.length > 2) return <em key={i}>{parte.slice(1, -1)}</em>;
    return parte;
  });
}

export default function PrivacidadPage() {
  const md = readFileSync(join(process.cwd(), "docs", "legal", "consentimiento-datos.md"), "utf8");
  const bloques = md.split(/\r?\n\r?\n/).map((b) => b.trim()).filter(Boolean);
  return (
    <main className="mx-auto max-w-2xl space-y-4 p-6 text-sm leading-relaxed" data-testid="legal-privacidad">
      {bloques.map((b, i) =>
        b.startsWith("# ") ? (
          <h1 key={i} className="text-2xl font-bold">{b.slice(2)}</h1>
        ) : (
          <p key={i}>{inline(b)}</p>
        ),
      )}
      <p className="text-xs opacity-60">Versión {CONSENT_VERSION}</p>
    </main>
  );
}
