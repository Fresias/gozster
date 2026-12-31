import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";
import {
  CLASE_ARMADA_PERMITIDA,
  CLASE_SIN_REGLA_PERMITIDA,
  CONTROL_DIRECTO,
  CONTROL_DIRECTO_PERMITIDO,
  LOTES_LISTOS,
  NOMBRES_METRICAS,
  RUTA_BASE,
  archivosStudio,
  cruzarClases,
  fuentesConClases,
  leerBase,
  loteDe,
  medirArchivo,
  medirControlDirecto,
  medirTodo,
} from "./helpers/studio-v3-deuda";

/**
 * Studio v3 · Contrato de deuda visual por archivo.
 *
 * - La base (fixtures/studio-v3-deuda-base.json) es la foto de la deuda al arrancar.
 * - Ningún archivo puede superar su base: la deuda solo baja.
 * - Cuando un PR baja la deuda, regenera la base y la incluye en el mismo PR:
 *     STUDIO_V3_DEUDA_ACTUALIZAR=1 npx vitest run src/__tests__/studio-v3-deuda-visual.spec.ts
 * - Los archivos de un lote listo (LOTES_LISTOS) y los archivos nuevos van en 0.
 */
const ROOT = process.cwd();

if (process.env.STUDIO_V3_DEUDA_ACTUALIZAR === "1") {
  const previa = fs.existsSync(path.resolve(ROOT, RUTA_BASE)) ? leerBase(ROOT) : null;
  const nueva = medirTodo(ROOT);
  if (previa) {
    // Al regenerar tampoco se permite subir: la base nueva nunca supera a la anterior.
    for (const [a, c] of Object.entries(nueva)) {
      for (const m of NOMBRES_METRICAS) {
        const tope = previa[a]?.[m] ?? 0;
        if ((c[m] ?? 0) > tope) c[m] = tope;
        if (c[m] === 0) delete c[m];
      }
      if (Object.keys(c).length === 0) delete nueva[a];
    }
  }
  fs.writeFileSync(path.resolve(ROOT, RUTA_BASE), `${JSON.stringify(nueva, null, 2)}\n`);
}

describe("Studio v3 · deuda visual por archivo (solo puede bajar)", () => {
  const base = leerBase(ROOT);
  const archivos = archivosStudio(ROOT);

  it("todo archivo de Studio tiene un lote asignado", () => {
    expect(archivos.filter((a) => !loteDe(a))).toEqual([]);
  });

  it("ningún archivo supera su base en ninguna métrica", () => {
    const subieron: string[] = [];
    for (const a of archivos) {
      const hoy = medirArchivo(a, ROOT);
      for (const m of NOMBRES_METRICAS) {
        const tope = base[a]?.[m] ?? 0;
        if ((hoy[m] ?? 0) > tope) subieron.push(`${a} · ${m}: ${hoy[m]} > ${tope}`);
      }
    }
    expect(subieron).toEqual([]);
  });

  it("la base está al día: si un archivo bajó, la base baja con él", () => {
    const desfasados: string[] = [];
    for (const [a, c] of Object.entries(base)) {
      const hoy = fs.existsSync(path.resolve(ROOT, a)) ? medirArchivo(a, ROOT) : {};
      for (const m of NOMBRES_METRICAS) {
        if ((hoy[m] ?? 0) < (c[m] ?? 0)) desfasados.push(`${a} · ${m}: base ${c[m]}, hoy ${hoy[m] ?? 0}`);
      }
    }
    expect(
      desfasados,
      "Regenerar con STUDIO_V3_DEUDA_ACTUALIZAR=1 npx vitest run src/__tests__/studio-v3-deuda-visual.spec.ts",
    ).toEqual([]);
  });

  it("los archivos de los lotes listos están en cero", () => {
    const pendientes: string[] = [];
    for (const a of archivos) {
      if (!LOTES_LISTOS.has(loteDe(a) ?? "")) continue;
      const hoy = medirArchivo(a, ROOT);
      for (const m of NOMBRES_METRICAS) if (hoy[m]) pendientes.push(`${a} · ${m}: ${hoy[m]}`);
    }
    expect(pendientes).toEqual([]);
  });

  it("la base no guarda ceros ni lotes ya listos", () => {
    const sobran = Object.entries(base).flatMap(([a, c]) => [
      ...Object.entries(c).filter(([, n]) => !n).map(([m]) => `${a} · ${m}: 0`),
      ...(LOTES_LISTOS.has(loteDe(a) ?? "") ? [`${a}: su lote ya está listo`] : []),
    ]);
    expect(sobran).toEqual([]);
  });
});

describe("Studio v3 · los controles salen de los envoltorios (etapa 5b)", () => {
  const hoy = medirControlDirecto(ROOT);

  it("la medida reconoce cada forma de importar y nada más", () => {
    const usa = (src: string) => [...src.matchAll(CONTROL_DIRECTO)].map((m) => m[1]);
    expect(usa('import { Button } from "@/components/ui/button";')).toEqual(["button"]);
    expect(usa('import {\n  Tabs,\n} from "../ui/tabs";')).toEqual(["tabs"]);
    expect(usa('const m = await import("@/components/ui/dropdown-menu");')).toEqual(["dropdown-menu"]);
    expect(usa('import { BotonEstado, type EstadoBoton } from "@/components/ui/boton-estado";')).toEqual(["boton-estado"]);
    expect(usa('import { ButtonGroup } from "@/components/ui/button-group"; import { Select } from "@/components/ui/select";')).toEqual([]);
  });

  it("ninguna pantalla importa directo `ui/button`, `ui/tabs` ni `ui/dropdown-menu`", () => {
    const nuevos = Object.entries(hoy).flatMap(([a, usa]) =>
      usa.filter((c) => !CONTROL_DIRECTO_PERMITIDO[a]?.includes(c)).map((c) => `${a} · ui/${c}`),
    );
    expect(nuevos, "Usar StudioButton, StudioBotonEstado, StudioTabs o StudioMenu de @/components/coach/glass (con `plano` si se repite)").toEqual([]);
  });

  it("los permisos que ya no se usan se quitan de la lista", () => {
    const sobran = Object.entries(CONTROL_DIRECTO_PERMITIDO).flatMap(([a, permite]) =>
      permite.filter((c) => !hoy[a]?.includes(c)).map((c) => `${a} · ui/${c}`),
    );
    expect(sobran, "Quitar estas entradas de CONTROL_DIRECTO_PERMITIDO: la deuda solo baja").toEqual([]);
  });

  it("ningún envoltorio recibe el control de siempre como hijo", () => {
    // El riel y el buscador en capas no tienen par clásico: reciben la barra y el buscador enteros. Alumnos pone su menú en reposo, plano.
    const permitidos = new Set([
      "src/components/coach/studio-shell.tsx · StudioRail",
      "src/components/coach/armazon/cabecera-escritorio.tsx · StudioSearch",
      "src/components/coach/directorio/columnas-alumnos.tsx · StudioRowActions",
    ]);
    const conHijo = archivosStudio(ROOT).flatMap((a) =>
      [...fs.readFileSync(path.resolve(ROOT, a), "utf8").matchAll(/<\/(Studio(?:Rail|Search|RowActions|Input|Select|Tabs|TabsSeccion))>/g)].map(
        (m) => `${a} · ${m[1]}`,
      ),
    );
    expect(conHijo.filter((c) => !permitidos.has(c))).toEqual([]);
  });
});

describe("Studio v3 · clases `s-*` y sus reglas (etapa 7)", () => {
  const { sinRegla, sinUso, armadas } = cruzarClases(leerCssStudioV3(), fuentesConClases(ROOT));

  it("la medida distingue uso, regla, plantilla, selector y comentario", () => {
    const css = `/* .s-nota */ .s-a { } .s-a--b:hover, .s-c > .s-d { } ::view-transition-new(.s-vt-x) { } [x] { view-transition-class: s-vt-x; }`;
    const tsx = 'cn("s-a", x && "s-e"); `s-c${x ? " otra" : ""}`; `s-a--${v}`; q(".s-d"); data-testid="kpi-mes-s-a--b"; // s-a--b';
    expect(cruzarClases(css, new Map([["a.tsx", tsx]]))).toEqual({
      sinRegla: { "s-e": ["a.tsx"] },
      sinUso: ["s-a--b", "s-d"],
      armadas: { "s-a--": ["a.tsx"] },
    });
  });

  it("una fracción pegada a la clase (`s-a.5`) no pasa por `s-a`", () => {
    expect(cruzarClases(".s-a { }", new Map([["a.tsx", '<div className="s-a.5 p-2.5" />']])).sinRegla).toEqual({ "s-a.5": ["a.tsx"] });
  });

  it("toda clase `s-*` que usa el código tiene su regla", () => {
    const faltan = Object.entries(sinRegla).filter(([c]) => !(c in CLASE_SIN_REGLA_PERMITIDA));
    expect(faltan, "Definir la clase en src/app/(coach)/studio/v3/ o sacarla del código").toEqual([]);
  });

  it("toda clase `s-*` de las hojas se usa", () => {
    expect(sinUso, "Borrar estas reglas de src/app/(coach)/studio/v3/: nadie escribe la clase").toEqual([]);
  });

  it("las clases se escriben enteras: una armada con plantilla no se puede comprobar", () => {
    expect(Object.entries(armadas).filter(([c]) => !(c in CLASE_ARMADA_PERMITIDA))).toEqual([]);
  });

  it("las excepciones que ya no hacen falta se quitan de la lista", () => {
    const sobran = [
      ...Object.keys(CLASE_SIN_REGLA_PERMITIDA).filter((c) => !sinRegla[c]),
      ...Object.keys(CLASE_ARMADA_PERMITIDA).filter((c) => !armadas[c]),
    ];
    expect(sobran).toEqual([]);
  });
});
