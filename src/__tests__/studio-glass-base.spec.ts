import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOJA_VIDRIO } from "@/components/coach/glass/vidrio/hoja";
import {
  AMBITO_VIDRIO as AMBITO_CSS,
  CLASES_PANTALLAS,
  ENTRADA,
  SALIDA,
  acotarSelector,
  clasesDePantallas,
  generar,
  moduloClases,
  tokenDe,
} from "../../scripts/glass-css.mjs";
import { CABECERA, DESTINO, EN_USO, PARCHES, aplicarParches, quitarParches } from "../../scripts/glass-vendor.mjs";
import { AMBITO, partirSelectores, reglasCss, tokensStudioV3, leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Vidrio de Studio (Liquid Glass) · Fase 0 · Base.
 *
 * Lo que esta fase promete y esta prueba sostiene:
 *  - la librería es una copia podada de un commit conocido: solo los archivos en uso, listados uno por uno,
 *    y cada uno sin cambios (más una línea de cabecera);
 *  - sus dos dependencias están fijadas a la versión exacta que pide ese commit;
 *  - el repo sigue compilando con Tailwind v3: la hoja de v4 se genera aparte, está al día,
 *    vive entera dentro de `.s-vidrio` y viaja como texto dentro del módulo del vidrio;
 *  - el vidrio está apagado por defecto y, apagado, ninguna pantalla carga la librería ni su hoja.
 */
const ROOT = process.cwd();
const leer = (rel: string) => fs.readFileSync(path.resolve(ROOT, rel), "utf8");
const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");

function caminar(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.resolve(ROOT, dir), { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) caminar(rel, out);
    else out.push(rel);
  }
  return out;
}

type Origen = { repo: string; commit: string; licencia: string; uiSdk: string; archivos: Record<string, string>; podados: string[] };
const origen = JSON.parse(leer(`${DESTINO}/ORIGEN.json`)) as Origen;
const pkg = JSON.parse(leer("package.json")) as {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
};

describe("Vidrio de Studio · Fase 0 · la librería es una copia sin cambios", () => {
  it("ORIGEN.json nombra el repositorio, un commit completo y la licencia", () => {
    expect(origen.repo).toBe("https://github.com/bilalgursen/liquid-glass");
    expect(origen.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(origen.licencia).toBe("MIT");
    expect(leer(`${DESTINO}/LICENSE`)).toMatch(/MIT License/);
    // Entre lo que se trajo y lo que se podó está la librería entera de ese commit.
    expect(Object.keys(origen.archivos).length + origen.podados.length).toBeGreaterThanOrEqual(30);
  });

  it("cada archivo es el de origen, byte por byte, detrás de una única línea de cabecera y sin contar los parches declarados", () => {
    const cabecera = Buffer.from(CABECERA, "utf8");
    const tocados: string[] = [];
    for (const [rel, hash] of Object.entries(origen.archivos)) {
      const bytes = fs.readFileSync(path.resolve(ROOT, DESTINO, rel));
      const empieza = bytes.subarray(0, cabecera.length).equals(cabecera);
      const deOrigen = quitarParches(rel, bytes.subarray(cabecera.length).toString("utf8"));
      if (!empieza || sha256(Buffer.from(deOrigen, "utf8")) !== hash) tocados.push(rel);
    }
    expect(tocados, "La librería no se edita: se vuelve a traer con scripts/glass-vendor.mjs").toEqual([]);
  });

  it("en la carpeta no hay código que no venga de origen", () => {
    const enDisco = caminar(DESTINO)
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => f.slice(DESTINO.length + 1))
      .sort();
    expect(enDisco).toEqual(Object.keys(origen.archivos).sort());
  });

  it("la copia es la lista EN_USO, ni más ni menos, y lo podado está nombrado", () => {
    expect(Object.keys(origen.archivos).sort()).toEqual([...EN_USO].sort());
    expect(origen.podados.filter((f) => EN_USO.includes(f))).toEqual([]);
    expect(origen.podados.filter((f) => fs.existsSync(path.resolve(ROOT, DESTINO, f)))).toEqual([]);
  });

  it("todo lo que queda se usa: se llega desde el módulo del vidrio, y ninguna importación quedó cortada", () => {
    // La librería va con @ts-nocheck: tsc no avisaría de una importación a un archivo podado.
    const resolver = (base: string) =>
      ["", ".ts", ".tsx"].map((ext) => base + ext).find((f) => /\.tsx?$/.test(f) && fs.existsSync(path.resolve(ROOT, f)));
    const importa = (f: string) =>
      [...leer(f).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
    const cortadas: string[] = [];
    const alcanzados = new Set<string>();
    const pendientes = caminar("src/components/coach/glass/vidrio")
      .filter((f) => /\.tsx?$/.test(f))
      .flatMap((f) => importa(f).filter((i) => i.startsWith("@/components/liquid-glass/")).map((i) => i.replace("@/", "src/")));
    while (pendientes.length > 0) {
      const pedido = pendientes.pop()!;
      const archivo = resolver(pedido);
      if (!archivo) cortadas.push(pedido);
      else if (!alcanzados.has(archivo)) {
        alcanzados.add(archivo);
        const dir = path.posix.dirname(archivo);
        pendientes.push(...importa(archivo).filter((i) => i.startsWith(".")).map((i) => path.posix.join(dir, i)));
      }
    }
    expect(cortadas).toEqual([]);
    expect([...alcanzados].map((f) => f.slice(DESTINO.length + 1)).sort()).toEqual([...EN_USO].sort());
  });

  it("la cabecera solo apaga el chequeo de tipos (la librería se escribe sin noUncheckedIndexedAccess)", () => {
    expect(CABECERA).toMatch(/^\/\/ @ts-nocheck[^\n]*\n$/);
  });
});

describe("Vidrio de Studio · Fase 0 · dependencias", () => {
  it("@ui-sdk/core y @ui-sdk/react van en la versión exacta que pide la librería", () => {
    expect(origen.uiSdk).toMatch(/^\d+\.\d+\.\d+(?:-[\w.]+)?$/);
    expect(pkg.dependencies["@ui-sdk/core"]).toBe(origen.uiSdk);
    expect(pkg.dependencies["@ui-sdk/react"]).toBe(origen.uiSdk);
  });

  it("Tailwind v4 es solo una herramienta de desarrollo; el repo sigue en v3", () => {
    expect(pkg.devDependencies.tailwindcss).toMatch(/^\^3\./);
    expect(pkg.devDependencies["tailwindcss-v4"]).toMatch(/^npm:tailwindcss@4\.\d+\.\d+$/);
    expect(pkg.devDependencies["@tailwindcss/cli"]).toMatch(/^4\.\d+\.\d+$/);
    expect(pkg.dependencies).not.toHaveProperty("tailwindcss-v4");
    expect(pkg.dependencies).not.toHaveProperty("@tailwindcss/cli");
    expect(pkg.scripts["glass:css"]).toBe("node scripts/glass-css.mjs");
  });

  it("Tailwind v3 no lee la librería ni los envoltorios (comparten nombres de clase con otro valor)", () => {
    const config = leer("tailwind.config.ts");
    expect(config).toContain('"!./src/components/liquid-glass/**"');
    expect(config).toContain('"!./src/components/coach/glass/**"');
  });
});

describe("Vidrio de Studio · Fase 0 · hoja de Tailwind v4, aparte y acotada", () => {
  const entrada = leer(ENTRADA).replace(/\/\*[\s\S]*?\*\//g, "");
  const hoja = HOJA_VIDRIO;
  const DENTRO = `:where(${AMBITO_CSS}, ${AMBITO_CSS} *)`;

  it("la entrada no trae el reinicio de v4 ni sus capas: solo el tema y las utilidades", () => {
    expect(entrada).toContain('@import "tailwindcss-v4/theme.css";');
    expect(entrada).toContain('@import "tailwindcss-v4/utilities.css" source(none);');
    expect(entrada).not.toMatch(/@import\s+["']tailwindcss(?:-v4)?["']/);
    expect(entrada).not.toMatch(/preflight/);
    expect(entrada).not.toMatch(/\blayer\(/);
    expect([...entrada.matchAll(/^@source "([^"]+)";$/gm)].map((m) => m[1])).toEqual([
      "../../liquid-glass/glass-*.tsx",
      "./vidrio",
    ]);
    // La hoja generada no se lee a sí misma (si no, nunca quedaría «al día»).
    expect(entrada).toContain('@source not "./vidrio/hoja.ts";');
  });

  it("la hoja guardada es la que se generaría hoy (npm run glass:css)", () => {
    const guardada = leer(SALIDA).replace(/\r\n/g, "\n");
    expect(guardada === generar(), `${SALIDA} está viejo: corré \`npm run glass:css\``).toBe(true);
    // El módulo guarda el CSS tal cual (String.raw): lo que se lee en el archivo es lo que llega a la página.
    expect(guardada).toContain(`String.raw\`${hoja}\`;`);
  });

  it("las clases que las pantallas pasan a un envoltorio Studio* están en la hoja (fase 3)", () => {
    // Una clase de la pantalla (`md:hidden`) y una de la pieza (`inline-flex`) pesan lo mismo: tienen
    // que salir de la misma hoja para que el orden lo ponga Tailwind y gane la de la pantalla.
    const guardadas = leer(CLASES_PANTALLAS).replace(/\r\n/g, "\n");
    expect(guardadas === moduloClases(), `${CLASES_PANTALLAS} está viejo: corré \`npm run glass:css\``).toBe(true);
    const clases = clasesDePantallas();
    expect(clases).toEqual([...clases].sort());
    expect(clases).toContain("md:w-72");
    expect(clases.some((c: string) => c.startsWith("s-"))).toBe(false);
    // GOZS-1490: el botón «Volver» de la ficha ya no se oculta en escritorio (no usa `md:hidden`).
    expect(hoja.indexOf(".md\\:w-72")).toBeGreaterThan(hoja.indexOf(":is(.w-full)"));
  });

  it("toda regla vive dentro de .s-vidrio y no suma especificidad", () => {
    const reglas = reglasCss(hoja);
    expect(reglas.length).toBeGreaterThan(400);
    const fuera = reglas.flatMap((r) => r.selectores).filter((s) => !s.includes(DENTRO) && s !== `:where(${AMBITO_CSS})`);
    expect(fuera).toEqual([]);
    expect(hoja).not.toMatch(/(^|[\s,}]):root\b|:host\b/);
    expect(acotarSelector(".flex")).toBe(`:is(.flex)${DENTRO}`);
    expect(acotarSelector(".a::placeholder")).toBe(`:is(.a)${DENTRO}::placeholder`);
  });

  it("no declara capas que v3 no conoce ni reglas sobre html o body", () => {
    expect([...new Set([...hoja.matchAll(/@layer\s+([\w-]+)/g)].map((m) => m[1]))]).toEqual(["properties"]);
    expect(hoja).not.toMatch(/@tailwind\b|@apply\b|@theme\b|@source\b/);
    const globales = reglasCss(hoja)
      .flatMap((r) => r.selectores)
      .filter((s) => /^(?::is\()?(?:html|body|\*)\b/.test(s));
    expect(globales).toEqual([]);
  });

  it("los colores son los tokens de Studio: de la librería solo quedan los que siguen el tono del fondo", () => {
    expect(hoja).not.toMatch(/^\s+[\w-]+:[^;{]*#3291FF/im); // el foco azul: queda en el nombre de la clase, no en su valor
    const fijos = reglasCss(hoja)
      .filter((r) => !r.selectores.every((s) => /glass-tone|^:where\(\.s-vidrio\)$/.test(s)))
      .filter((r) => /(?:^|[;{\s])(?:color|background-color|border-color|outline-color|--tw-ring-color):[^;]*(?:var\(--color-|#[0-9a-f]{3,8}\b)/i.test(r.cuerpo))
      .map((r) => r.selectores.join(", "));
    expect(fijos).toEqual([]);

    // Los fijos valen lo mismo que los tokens de Studio.
    const css = leerCssStudioV3();
    const [dia, noche] = [tokensStudioV3(css, "dia"), tokensStudioV3(css, "noche")];
    const fijo = (n: string) => new RegExp(`--color-${n}: ([^;]+);`).exec(entrada)?.[1];
    expect(fijo("white")).toBe(noche["--s-fg"]);
    expect(fijo("neutral-900")).toBe(dia["--s-fg"]);
    expect(fijo("neutral-800")).toBe(noche["--s-surface"]);
    expect(fijo("neutral-300")).toBe(noche["--s-fg-2"]);
    expect(fijo("red-400")).toBe(noche["--s-error-fg"]);
  });

  it("traduce por lo que el color pinta y por el tema, no por su nombre", () => {
    const NOCHE = ".x:where(.dark, .dark *)";
    expect(tokenDe(".x", "outline-color", "#3291FF")).toBe("var(--s-fg)");
    expect(tokenDe(".x", "background-color", "var(--color-white)")).toBe("var(--s-surface)");
    expect(tokenDe(NOCHE, "background-color", "var(--color-white)")).toBe("var(--s-fg)");
    expect(tokenDe(".x", "color", "var(--color-neutral-900)")).toBe("var(--s-fg)");
    expect(tokenDe(NOCHE, "background-color", "var(--color-neutral-900)")).toBe("var(--s-surface)");
    expect(tokenDe(NOCHE, "border-color", "var(--color-white)")).toBe("var(--s-fg)");
    expect(tokenDe('.x[data-glass-tone="dark"]', "color", "var(--color-white)")).toBeNull();
  });

  it("las @property que comparte con v3 no restringen el valor (salvo las ya compatibles)", () => {
    // `@property` es global. v3 usa varias `--tw-*` con el mismo nombre; con sintaxis "*" siguen aceptando
    // cualquier valor. Las tipadas se listan a mano: v3 no las usa, o las usa con un valor de ese tipo.
    const tipadas = [...hoja.matchAll(/@property\s+(--[\w-]+)\s*\{([^}]*)\}/g)]
      .map((m) => [m[1]!, /syntax:\s*"([^"]*)"/.exec(m[2]!)?.[1] ?? ""] as const)
      .filter(([, sintaxis]) => sintaxis !== "*");
    expect(tipadas).toEqual([
      ["--tw-shadow-alpha", "<percentage>"],
      ["--tw-inset-shadow-alpha", "<percentage>"],
      ["--tw-ring-offset-width", "<length>"],
      ["--tw-drop-shadow-alpha", "<percentage>"],
    ]);
  });

  it("no pasa por el PostCSS del repo (Tailwind v3): es un módulo de texto, no un .css", () => {
    expect(SALIDA).toMatch(/\/vidrio\/hoja\.ts$/);
    expect(caminar("src/components/coach/glass").filter((f) => f.endsWith(".css"))).toEqual([ENTRADA]);
    expect(leer("src/components/coach/glass/vidrio/estilo.tsx")).toContain('<style href="gozster-vidrio" precedence="vidrio">');
  });

  it("los envoltorios abren el ámbito con la misma clase que acota la hoja", () => {
    expect(leer("src/components/coach/glass/interruptor.ts")).toContain(`AMBITO_VIDRIO = "${AMBITO_CSS.slice(1)}"`);
    expect(partirSelectores(`${acotarSelector(".a")}, ${acotarSelector(".b")}`)).toHaveLength(2);
  });
});

describe("Vidrio de Studio · Fase 0 · apagado por defecto y sin peso cuando está apagado", () => {
  const fuentes = caminar("src").filter((f) => /\.tsx?$/.test(f) && !f.startsWith(`${DESTINO}/`));

  it("se prende solo con NEXT_PUBLIC_STUDIO_GLASS=on y el layout lo refleja en data-glass", () => {
    expect(leer("src/components/coach/glass/interruptor.ts")).toContain(
      'VIDRIO_POR_ENTORNO = process.env.NEXT_PUBLIC_STUDIO_GLASS === "on"',
    );
    expect(leer("src/app/(coach)/studio/layout.tsx")).toContain('data-glass={VIDRIO_POR_ENTORNO ? "on" : "off"}');
  });

  it("solo el módulo del vidrio importa la librería, sus dependencias y la hoja", () => {
    const MODULO = "src/components/coach/glass/vidrio/";
    const importan = fuentes.filter((f) => /from\s+["'](?:@\/components\/liquid-glass|@ui-sdk\/)/.test(leer(f)));
    expect(importan.length).toBeGreaterThan(0);
    expect(importan.filter((f) => !f.startsWith(MODULO))).toEqual([]);
    const hoja = fuentes.filter((f) => /["'](?:\.\/hoja|[^"']*\/vidrio\/hoja)["']/.test(leer(f)) && !/\.(spec|test)\.tsx?$/.test(f));
    expect(hoja).toEqual([`${MODULO}estilo.tsx`]);
    // La entrada de Tailwind v4 no la importa nadie: solo la lee el generador.
    expect(fuentes.filter((f) => /import\s[^;]*vidrio\.entrada\.css/.test(leer(f)))).toEqual([]);
  });

  it("al módulo del vidrio se llega por un único import() diferido", () => {
    const llegan = fuentes
      .filter((f) => !f.startsWith("src/components/coach/glass/vidrio/") && !/\.(spec|test)\.tsx?$/.test(f))
      .filter((f) => /["'](?:\.\/vidrio|@\/components\/coach\/glass\/vidrio)(?:\/[\w-]+)?["']/.test(leer(f)));
    expect(llegan).toEqual(["src/components/coach/glass/contexto.tsx"]);
    const contexto = leer("src/components/coach/glass/contexto.tsx");
    expect(contexto).toContain('import("./vidrio")');
    expect(contexto).not.toMatch(/^import\s[^;]*from\s+["']\.\/vidrio["']/m);
  });

  it("el token de la lente existe de día y de noche", () => {
    const css = leerCssStudioV3();
    expect(tokensStudioV3(css, "dia")["--s-lens"]).toBe("#FFFFFF");
    expect(tokensStudioV3(css, "noche")["--s-lens"]).toBe("#3F3F46");
    expect(css).toContain(`${AMBITO} .s-vidrio-caja`);
  });
});
