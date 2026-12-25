import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { textoAviso } from "@/components/coach/avisos-studio";
import { ProveedorVidrio, StudioButton, StudioTabs, precargarVidrio } from "@/components/coach/glass";
import { StudioTabsPanel, StudioTabsRaiz, StudioTabsSeccion } from "@/components/coach/glass/studio-tabs-seccion";
import { Segmented } from "@/components/ui/segmented";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TINTE_AVISO } from "@/components/coach/glass/vidrio/avisos";
import { fuenteCobros } from "./helpers/fuente-cobros";
import { contraste, leerCssStudioV3, resolver, tokensStudioV3 } from "./helpers/studio-v3-css";

/**
 * Vidrio de Studio (Liquid Glass) · Fase 4 · Sección por sección.
 *
 * Lo que apareció al recorrer cada sección con el vidrio prendido: las pestañas compuestas de Rutinas,
 * el acomodo de los botones de vidrio donde Studio acomoda a `.s-btn` y el texto de los avisos.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const conVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>);
const sinVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo={false}>{nodo}</ProveedorVidrio>);
const nada = () => {};
const leer = (ruta: string) => fs.readFileSync(path.join(process.cwd(), ruta), "utf8");

beforeAll(async () => {
  await precargarVidrio();
});

describe("Fase 4 · pestañas con paneles (StudioTabsSeccion)", () => {
  const lista = (variante: "underline" | "segmented") => (
    <TabsList variant={variante} data-testid="vistas">
      <TabsTrigger value="alumnos" data-testid="tab-de-alumnos" aria-label="De alumnos">
        De alumnos <span className="s-contador">32</span>
      </TabsTrigger>
      <TabsTrigger value="plantillas" data-testid="tab-plantillas">
        Mis Plantillas <span className="s-contador">0</span>
      </TabsTrigger>
    </TabsList>
  );
  const pestanas = (variante?: "subrayado" | "segmentado") => (
    <StudioTabsRaiz value="alumnos" onValueChange={nada}>
      <StudioTabsSeccion
        variante={variante}
        value="alumnos"
        onChange={nada}
        aria-label="Vistas de rutinas"
        data-testid="vistas"
        options={[
          { value: "alumnos", label: "De alumnos", "aria-label": "De alumnos", cuenta: 32, testId: "tab-de-alumnos" },
          { value: "plantillas", label: "Mis Plantillas", cuenta: 0, testId: "tab-plantillas" },
        ]}
      />
      <StudioTabsPanel value="alumnos">Panel de alumnos</StudioTabsPanel>
    </StudioTabsRaiz>
  );
  const deSiempre = (variante: "underline" | "segmented") => (
    <Tabs value="alumnos" onValueChange={nada}>
      {lista(variante)}
      <StudioTabsPanel value="alumnos">Panel de alumnos</StudioTabsPanel>
    </Tabs>
  );

  it("apagado: el HTML es el de las pestañas de siempre, letra por letra, en sus dos variantes", () => {
    expect(sinVidrio(pestanas("segmentado"))).toBe(html(deSiempre("segmented")));
    expect(sinVidrio(pestanas())).toBe(html(deSiempre("underline")));
  });

  it("prendido: GlassTabs con los mismos data-testid y los contadores; el panel sigue plano", () => {
    const salida = conVidrio(pestanas("segmentado"));
    expect(salida).toContain('role="radiogroup"');
    expect(salida).toContain('aria-label="Vistas de rutinas"');
    expect(salida).not.toContain('role="tablist"');
    for (const id of ["vistas", "tab-de-alumnos", "tab-plantillas"]) expect(salida).toContain(`data-testid="${id}"`);
    expect(salida).toMatch(/<span class="s-vidrio-cuenta">32<\/span>/);
    expect(salida).toMatch(/<span class="s-vidrio-cuenta">0<\/span>/);
    expect(salida).toContain("Panel de alumnos");
  });

  it("con una opción deshabilitada, o repetidas por fila (`plano`), StudioTabs es Segmented también con el vidrio prendido", () => {
    const props = { value: "alumnos", onChange: nada, "aria-label": "Vistas" };
    const deshabilitada = [{ value: "alumnos", label: "De alumnos", disabled: true }];
    expect(conVidrio(<StudioTabs {...props} options={deshabilitada} />)).toBe(html(<Segmented {...props} options={deshabilitada} />));
    expect(conVidrio(<StudioTabs plano {...props} options={["alumnos", "otros"]} />)).toBe(
      html(<Segmented {...props} options={["alumnos", "otros"]} />),
    );
  });

  it("Rutinas: las dos tiras pasan por StudioTabsSeccion y conservan sus data-testid", () => {
    const src = fuentePantalla("rutinas-library.tsx");
    expect(src).toMatch(/<StudioTabsSeccion<PestanaPrincipal>[\s\S]*?data-testid="rutinas-main-nav-tabs"/);
    expect(src).toMatch(/<StudioTabsSeccion\s+variante="segmentado"\s+value=\{subTab\}[\s\S]*?data-testid="rutinas-sub-tabs"/);
    for (const id of [
      "tab-biblioteca-plantillas",
      "tab-constructor-visual",
      "tab-de-alumnos",
      "tab-plantillas-maestras",
      "tab-compartidas-conmigo",
      "tab-borradores",
      "tab-archivadas",
    ]) {
      // Una sola vez: el envoltorio la pone en la pestaña de siempre o en la opción de vidrio.
      expect(src.split(`"${id}"`), id).toHaveLength(2);
      expect(src, id).toContain(`testId: "${id}"`);
    }
    // El cambio de sección es uno solo para las dos caras: entrar al constructor abre una rutina en blanco.
    expect(src).toContain("onChange={elegirPestanaPrincipal}");
    expect(src).toContain("onValueChange={(val) => elegirPestanaPrincipal(val as PestanaPrincipal)}");
  });

  it("la membresía de la ficha usa el envoltorio con `plano`: cuatro rótulos no entran en la columna", () => {
    const src = leer("src/components/coach/student-detail/islas/isla-administrativa.tsx");
    expect(src).toMatch(/<StudioTabsSeccion\s+plano\b[\s\S]*?className="flex-wrap border-b border-border pb-2"/);
    const tira = (
      <StudioTabsRaiz value="a" onValueChange={() => {}}>
        <StudioTabsSeccion plano aria-label="Vista" className="flex-wrap" value="a" onChange={() => {}} options={[{ value: "a", label: "A" }]} />
      </StudioTabsRaiz>
    );
    expect(conVidrio(tira)).toBe(sinVidrio(tira));
    expect(sinVidrio(tira)).toContain("flex-wrap");
  });
});

describe("Fase 4 · el botón de vidrio se acomoda donde Studio acomoda a .s-btn", () => {
  it("el botón de vidrio dice su variante", () => {
    const principal = conVidrio(<StudioButton>Guardar</StudioButton>);
    const secundario = conVidrio(<StudioButton variant="outline">Cancelar</StudioButton>);
    expect(principal).toMatch(/<button[^>]*data-variante="default"/);
    expect(secundario).toMatch(/<button[^>]*data-variante="outline"/);
    // Apagado no cambia nada: el botón de siempre no lleva el atributo.
    expect(sinVidrio(<StudioButton>Guardar</StudioButton>)).not.toContain("data-variante");
  });

  it("cada regla de acomodo de .s-btn tiene su par para .s-vidrio-boton, con el mismo corte", () => {
    const css = leerCssStudioV3();
    const pares: Array<[RegExp, RegExp]> = [
      [/\.s-dialogo__pie > \.s-btn \{ flex: 1 1 0; \}/, /\.s-dialogo__pie > \.s-vidrio-boton \{ flex: 1 1 0; \}/],
      [
        /\.s-acciones > \.s-btn--primario \{ flex: 1 1 100%; order: 3; \}/,
        /\.s-acciones > \.s-vidrio-boton\[data-variante="default"\] \{ flex: 1 1 100%; order: 3; \}/,
      ],
      [/\.s-error-ruta \.s-btn \{ width: 100%; \}/, /\.s-error-ruta \.s-vidrio-boton \{ width: 100%; \}/],
    ];
    for (const [deSiempre, deVidrio] of pares) {
      expect(css, String(deSiempre)).toMatch(deSiempre);
      expect(css, String(deVidrio)).toMatch(deVidrio);
    }
    const hoja14 = leer("src/app/(coach)/studio/v3/14-vidrio.css");
    expect(hoja14).toMatch(/@media \(max-width: 767px\) \{[^@]*\.s-dialogo__pie > \.s-vidrio-boton/);
    expect(hoja14).toMatch(/@media \(max-width: 639px\) \{[^@]*\.s-error-ruta \.s-vidrio-boton/);
  });
});

describe("Fase 4 · texto de los avisos de vidrio", () => {
  it("une título y mensaje sin doblar la puntuación", () => {
    expect(textoAviso("Rutina asignada", "Martina ya la ve en su app")).toBe("Rutina asignada. Martina ya la ve en su app");
    expect(textoAviso("¡Listo!", "Se asignó la rutina")).toBe("¡Listo! Se asignó la rutina");
    expect(textoAviso("¿Guardado?", "Revisá la ficha")).toBe("¿Guardado? Revisá la ficha");
    expect(textoAviso("  Pago registrado  ")).toBe("Pago registrado");
  });
});

describe("Etapa 5b · el aviso de vidrio se lee sobre cualquier fondo", () => {
  /** `arriba` con esa opacidad sobre `abajo` (como mezcla el navegador). */
  const sobre = (arriba: string, opacidad: number, abajo: string) => {
    const canal = (hex: string, i: number) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const mezcla = [0, 1, 2].map((i) => Math.round(canal(arriba, i) * opacidad + canal(abajo, i) * (1 - opacidad)));
    return `#${mezcla.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
  };

  it.each(["dia", "noche"] as const)("en %s pasa 4,5:1 sobre negro y sobre blanco, también el texto atenuado", (tema) => {
    const t = tokensStudioV3(leerCssStudioV3(), tema);
    const superficie = resolver(t["--s-surface"]!, t);
    const tinta = resolver(t["--s-fg"]!, t);
    for (const detras of ["#000000", "#ffffff", resolver(t["--s-primary"]!, t), resolver(t["--s-error"]!, t)]) {
      const fondo = sobre(superficie, TINTE_AVISO, detras);
      expect(contraste(tinta, fondo), `texto sobre ${detras}`).toBeGreaterThanOrEqual(4.5);
      // La librería atenúa «Cerrar» y el detalle al 70 %.
      expect(contraste(sobre(tinta, 0.7, fondo), fondo), `atenuado sobre ${detras}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("los avisos de Studio usan ese tinte", () => {
    expect(leer("src/components/coach/glass/vidrio/avisos.tsx")).toContain("tint={TINTE_AVISO}");
  });
});

describe("Fase 4 · las acciones de fila no se van bajo el dedo", () => {
  const fuente = leer("src/components/coach/glass/studio-row-actions.tsx");

  it("solo el mouse señala la fila: un toque usa las acciones en reposo", () => {
    // En el acto (`flushSync`): si el grupo llegara entre presionar y soltar, el botón se iría y el clic se perdería.
    expect(fuente).toMatch(/const entrar = \(e: PointerEvent\) => \{\s*(?:\/\/.*\s*)?if \(e\.pointerType === "mouse"\) flushSync\(\(\) => setActiva\(true\)\);/);
  });

  it("solo el foco de teclado monta el grupo: el foco que deja un clic no saca el botón antes del clic", () => {
    expect(fuente).toMatch(/!destino\.matches\(":focus-visible"\)\) return;/);
  });

  it("con una ventana abierta desde la fila el grupo se queda, para que el foco pueda volver", () => {
    expect(fuente).toContain(`const SELECTOR_CAPA = '[role="dialog"], [role="alertdialog"]';`);
    expect(fuente).toMatch(/foco\?\.closest\(SELECTOR_CAPA\)\) \{\s*document\.addEventListener\("focusin", alSalirDeLaCapa\);\s*return;/);
    expect(fuente).toMatch(/document\.removeEventListener\("focusin", alSalirDeLaCapa\);\s*fila\.removeEventListener/);
  });

  it("en reposo están las acciones con su palabra, que son las que responden al toque", () => {
    // Alumnos las pasa como hijo (excepción temporal); en Cobros las dibuja el envoltorio por `nombres`.
    expect(leer("src/components/coach/directorio/columnas-alumnos.tsx")).toMatch(/<StudioRowActions\b[\s\S]*?<\/StudioRowActions>/);
    expect(fuenteCobros()).toMatch(/<StudioRowActions\s+nombres\b/);
    expect(fuente).toMatch(/resto\.nombres \? \(\s*<AccionesClasicas \{\.\.\.resto\} \/>/);
  });
});
