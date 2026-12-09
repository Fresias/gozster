import * as React from "react";
import * as fs from "node:fs";
import * as path from "node:path";

/** Convierte `**negrita**` y `*cursiva*` en JSX; el resto queda como texto. */
function inline(texto: string): React.ReactNode[] {
  return texto.split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((trozo, i) => {
    if (trozo.startsWith("**")) return <strong key={i}>{trozo.slice(2, -2)}</strong>;
    if (trozo.startsWith("*") && trozo.length > 1) return <em key={i}>{trozo.slice(1, -1)}</em>;
    return trozo;
  });
}

/** Renderiza el markdown estático (títulos `#` y párrafos) sin librería de markdown. */
export function renderizarMarkdownLegal(md: string): React.ReactNode {
  return md
    .split(/\r?\n\s*\r?\n/)
    .map((bloque) => bloque.trim())
    .filter(Boolean)
    .map((bloque, i) =>
      bloque.startsWith("# ") ? (
        <h1 key={i}>{inline(bloque.slice(2))}</h1>
      ) : (
        <p key={i}>{inline(bloque)}</p>
      ),
    );
}

/** Server component: lee `docs/legal/consentimiento-datos.md` en build/SSR. */
export function TextoLegalConsentimiento() {
  const md = fs.readFileSync(path.join(process.cwd(), "docs", "legal", "consentimiento-datos.md"), "utf-8");
  return <div className="space-y-3 text-sm leading-relaxed">{renderizarMarkdownLegal(md)}</div>;
}
