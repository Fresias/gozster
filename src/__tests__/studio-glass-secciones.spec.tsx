import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import { ProveedorVidrio, StudioButton, StudioTabs, precargarVidrio } from "@/components/coach/glass";
import { textoAviso } from "@/components/coach/glass/studio-aviso";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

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

describe("Fase 4 · pestañas compuestas (TabsList) como hijo de StudioTabs", () => {
  const lista = (
    <TabsList variant="segmented" data-testid="vistas">
      <TabsTrigger value="alumnos" data-testid="tab-de-alumnos">
        De alumnos <span className="s-contador">32</span>
      </TabsTrigger>
      <TabsTrigger value="plantillas" data-testid="tab-plantillas">
        Mis Plantillas <span className="s-contador">1</span>
      </TabsTrigger>
    </TabsList>
  );
  const pestanas = (
    <Tabs value="alumnos" onValueChange={nada}>
      <StudioTabs
        value="alumnos"
        onChange={nada}
        aria-label="Vistas de rutinas"
        data-testid="vistas"
        options={[
          { value: "alumnos", label: "De alumnos", badge: 32, testId: "tab-de-alumnos" },
          { value: "plantillas", label: "Mis Plantillas", badge: 1, testId: "tab-plantillas" },
        ]}
      >
        {lista}
      </StudioTabs>
    </Tabs>
  );

  it("apagado: el HTML es el de las pestañas de siempre, letra por letra", () => {
    expect(sinVidrio(pestanas)).toBe(html(<Tabs value="alumnos" onValueChange={nada}>{lista}</Tabs>));
  });

  it("prendido: GlassTabs con los mismos data-testid y los contadores", () => {
    const salida = conVidrio(pestanas);
    expect(salida).toContain('role="radiogroup"');
    expect(salida).toContain('aria-label="Vistas de rutinas"');
    expect(salida).not.toContain('role="tablist"');
    for (const id of ["vistas", "tab-de-alumnos", "tab-plantillas"]) expect(salida).toContain(`data-testid="${id}"`);
    expect(salida).toMatch(/<span class="s-vidrio-cuenta">32<\/span>/);
  });

  it("con una opción deshabilitada se queda en las pestañas de siempre también con el vidrio prendido", () => {
    const conDeshabilitada = (
      <Tabs value="alumnos" onValueChange={nada}>
        <StudioTabs value="alumnos" onChange={nada} options={[{ value: "alumnos", label: "De alumnos", disabled: true }]}>
          {lista}
        </StudioTabs>
      </Tabs>
    );
    expect(conVidrio(conDeshabilitada)).toContain('role="tablist"');
  });

  it("Rutinas: las dos tiras pasan por StudioTabs y conservan sus data-testid", () => {
    const src = leer("src/components/coach/rutinas-library.tsx");
    expect(src).toMatch(/<StudioTabs<PestanaPrincipal>[\s\S]*?data-testid="rutinas-main-nav-tabs"[\s\S]*?<TabsList data-testid="rutinas-main-nav-tabs">[\s\S]*?<\/TabsList>\s*<\/StudioTabs>/);
    expect(src).toMatch(/<StudioTabs\s+value=\{subTab\}[\s\S]*?data-testid="rutinas-sub-tabs"[\s\S]*?<TabsList variant="segmented" data-testid="rutinas-sub-tabs">[\s\S]*?<\/TabsList>\s*<\/StudioTabs>/);
    for (const id of [
      "tab-biblioteca-plantillas",
      "tab-constructor-visual",
      "tab-de-alumnos",
      "tab-plantillas-maestras",
      "tab-compartidas-conmigo",
      "tab-borradores",
      "tab-archivadas",
    ]) {
      // Una vez en la opción de vidrio (`testId`) y otra en la pestaña de siempre (`data-testid`).
      expect(src, id).toContain(`testId: "${id}"`);
      expect(src, id).toContain(`data-testid="${id}"`);
    }
    // El cambio de sección es uno solo para las dos caras: entrar al constructor abre una rutina en blanco.
    expect(src).toContain("onChange={elegirPestanaPrincipal}");
    expect(src).toContain("onValueChange={(val) => elegirPestanaPrincipal(val as PestanaPrincipal)}");
  });

  it("la membresía de la ficha sigue con sus pestañas de siempre: cuatro rótulos no entran en la columna", () => {
    const src = leer("src/components/coach/student-detail/islas/isla-administrativa.tsx");
    expect(src).toContain('<TabsList className="flex-wrap border-b border-border pb-2">');
    expect(src).not.toContain("<StudioTabs");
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

  it("los dos usos reales pasan las acciones de siempre como hijo (son las que responden al toque)", () => {
    for (const ruta of ["src/components/coach/directorio/columnas-alumnos.tsx", "src/components/coach/cobros-panel.tsx"]) {
      const pantalla = leer(ruta);
      expect(pantalla, ruta).toMatch(/<StudioRowActions\b[\s\S]*?<\/StudioRowActions>/);
    }
  });
});
