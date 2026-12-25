import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ProveedorVidrio,
  StudioButton,
  StudioInput,
  StudioKpi,
  StudioMenu,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuTrigger,
  StudioRowActions,
  StudioSearch,
  StudioSelect,
  StudioTabs,
  StudioToaster,
  VIDRIO_POR_ENTORNO,
  precargarVidrio,
} from "@/components/coach/glass";
import { Button } from "@/components/ui/button";
import { Check, Pencil, Trash2 } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { KpiCard } from "@/components/ui/kpi-card";
import { SearchInput } from "@/components/ui/search-input";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Toaster } from "@/components/ui/toast";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Vidrio de Studio (Liquid Glass) · Fase 1 · Envoltorios.
 *
 * Cada envoltorio `Studio*` es el componente de siempre con el vidrio apagado (hoy, en todo Studio)
 * y la pieza de vidrio con el vidrio prendido. Las pantallas no notan la diferencia: mismas
 * propiedades, mismos `data-testid`, mismos nombres accesibles.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const conVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>);
const sinVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo={false}>{nodo}</ProveedorVidrio>);
const nada = () => {};

const OPCIONES = [
  { value: "semana", label: "Semana" },
  { value: "mes", label: "Mes", badge: 7 },
] as const;
const LISTAS = [
  { value: "alumnos", label: "Alumnos" },
  { value: "grupos", label: "Grupos" },
];
const acciones = () => [
  { id: "resolver", etiqueta: "Resolver", icono: <Check />, onSelect: nada, "data-testid": "fila-resolver" },
];
const menu = () => [
  { id: "editar", etiqueta: "Editar", icono: <Pencil />, onSelect: nada },
  { id: "descartar", etiqueta: "Descartar", icono: <Trash2 />, destructiva: true, onSelect: nada },
];

describe("Vidrio de Studio · Fase 1 · con el vidrio apagado nada cambia", () => {
  it("apagado es el valor por defecto: sin proveedor se dibuja el componente de siempre", () => {
    expect(VIDRIO_POR_ENTORNO).toBe(false);
    expect(html(<StudioButton>Guardar</StudioButton>)).toBe(html(<Button>Guardar</Button>));
  });

  it.each([
    ["default", {}],
    ["outline + sm", { variant: "outline", size: "sm" }],
    ["destructive + loading", { variant: "destructive", loading: true }],
    ["icon", { size: "icon", "aria-label": "Filtrar" }],
    ["block + disabled", { block: true, disabled: true }],
  ] as const)("StudioButton (%s) es Button", (_, props) => {
    expect(sinVidrio(<StudioButton {...props}>Guardar</StudioButton>)).toBe(html(<Button {...props}>Guardar</Button>));
  });

  it("StudioTabs es Segmented", () => {
    const props = { value: "mes", onChange: nada, options: [...OPCIONES], "aria-label": "Período", "data-testid": "periodo" };
    expect(sinVidrio(<StudioTabs {...props} />)).toBe(html(<Segmented {...props} />));
  });

  it("StudioKpi es KpiCard; `destacado` solo existe con el vidrio prendido", () => {
    const props = { label: "Entrenamientos", periodo: "Este mes", value: 86, subtitle: "Doce más", testId: "kpi" };
    expect(sinVidrio(<StudioKpi {...props} destacado />)).toBe(html(<KpiCard {...props} />));
  });

  it("StudioInput es Input, o SearchInput si es de búsqueda", () => {
    expect(sinVidrio(<StudioInput aria-label="Nombre" value="a" onValueChange={nada} data-testid="campo" />)).toBe(
      html(<Input aria-label="Nombre" value="a" onChange={nada} data-testid="campo" />),
    );
    expect(sinVidrio(<StudioInput busqueda aria-label="Buscar" value="a" onValueChange={nada} data-testid="busca" />)).toBe(
      html(<SearchInput aria-label="Buscar" value="a" onChange={nada} onClear={nada} data-testid="busca" />),
    );
  });

  it("StudioSelect es el <select> nativo de Studio", () => {
    expect(
      sinVidrio(<StudioSelect aria-label="Lista" value="grupos" onValueChange={nada} options={LISTAS} data-testid="lista" />),
    ).toBe(html(<Select size="lg" aria-label="Lista" value="grupos" onChange={nada} options={LISTAS} data-testid="lista" />));
  });

  it("StudioSearch dibuja el buscador que recibe y StudioToaster es Toaster", () => {
    const buscador = <SearchInput aria-label="Buscar" data-testid="buscador" />;
    expect(sinVidrio(<StudioSearch label="Buscar" layers={[]} onAction={nada}>{buscador}</StudioSearch>)).toBe(html(buscador));
    expect(sinVidrio(<StudioToaster data-testid="avisos" />)).toBe(html(<Toaster data-testid="avisos" />));
  });

  it("StudioMenu y StudioRowActions usan los botones y el menú de Studio", () => {
    const menuHtml = sinVidrio(
      <StudioMenu>
        <StudioMenuTrigger data-testid="filtro">Actividad</StudioMenuTrigger>
        <StudioMenuContent>
          <StudioMenuItem onSelect={nada}>Mostrar todas</StudioMenuItem>
        </StudioMenuContent>
      </StudioMenu>,
    );
    expect(menuHtml).toContain('data-testid="filtro"');
    expect(menuHtml).toContain("s-btn s-btn--contorno");
    const filaHtml = sinVidrio(
      <StudioRowActions aria-label="Acciones para la fila" acciones={acciones()} menu={menu()} data-testid="fila" />,
    );
    expect(filaHtml).toMatch(/<div role="group" aria-label="Acciones para la fila" data-testid="fila" class="s-acciones-fila">/);
    expect(filaHtml).toContain('aria-label="Resolver"');
    expect(filaHtml).toContain('data-testid="fila-resolver"');
    expect(filaHtml).toContain('aria-label="Más acciones"');
  });

  it("apagado no queda rastro del vidrio en el HTML", () => {
    const todo = sinVidrio(
      <>
        <StudioButton>Guardar</StudioButton>
        <StudioTabs value="mes" onChange={nada} options={[...OPCIONES]} />
        <StudioKpi label="Entrenamientos" value={86} destacado />
        <StudioInput busqueda aria-label="Buscar" value="" onValueChange={nada} />
        <StudioSelect aria-label="Lista" value={null} onValueChange={nada} options={LISTAS} />
        <StudioRowActions aria-label="Acciones" acciones={acciones()} menu={menu()} />
        <StudioToaster />
      </>,
    );
    expect(todo).not.toMatch(/s-vidrio|data-glass/);
  });
});

describe("Vidrio de Studio · Fase 1 · con el vidrio prendido", () => {
  beforeAll(async () => {
    await precargarVidrio();
  });

  it("StudioButton es un botón de vidrio teñido con los tokens de Studio y conserva sus atributos", () => {
    const h = conVidrio(
      <StudioButton data-testid="alta" type="submit" name="accion">
        Alta de alumno
      </StudioButton>,
    );
    // Delante va la hoja propia de la librería (<style>): el envoltorio en sí es un <button>.
    expect(h.replace(/<style[\s\S]*?<\/style>/g, "")).toMatch(/^<button\b/);
    expect(h).toContain('data-testid="alta"');
    expect(h).toContain('type="submit"');
    expect(h).toContain('name="accion"');
    expect(h).toContain("s-vidrio s-vidrio-boton");
    expect(h).toContain("bg-[var(--s-primary)] text-[var(--s-on-primary)]");
    expect(h).toContain("Alta de alumno");
    expect(h).not.toContain("s-btn");
  });

  it("el alto de cada control es el de Studio (32, 36 y 40 px; 48 con dedo), no el de la librería", () => {
    const alto = (nodo: React.ReactElement) => /data-alto="(\w+)"/.exec(conVidrio(nodo))?.[1];
    expect(alto(<StudioButton size="sm">A</StudioButton>)).toBe("sm");
    expect(alto(<StudioButton>A</StudioButton>)).toBe("md");
    expect(alto(<StudioButton size="icon" aria-label="A" />)).toBe("md");
    expect(alto(<StudioButton size="lg">A</StudioButton>)).toBe("lg");
    expect(alto(<StudioTabs value="mes" onChange={nada} options={[...OPCIONES]} aria-label="Período" />)).toBe("md");
    // El selector mide lo mismo en los dos modos: 40 px, o el alto que pida la barra.
    expect(alto(<StudioSelect aria-label="Lista" value={null} onValueChange={nada} options={LISTAS} />)).toBe("lg");
    for (const talla of ["sm", "md"] as const) {
      expect(alto(<StudioSelect size={talla} aria-label="Lista" value={null} onValueChange={nada} options={LISTAS} />)).toBe(talla);
    }
    expect(conVidrio(<StudioInput aria-label="Nombre" value="" onValueChange={nada} />)).toContain("s-vidrio-campo--md");
    const css = leerCssStudioV3().replace(/\s+/g, " ");
    for (const [talla, token] of [["sm", "--s-h-sm"], ["md", "--s-h-md"], ["lg", "--s-h-lg"]]) {
      expect(css).toMatch(new RegExp(`\\[data-alto="${talla}"\\][^{}]*\\{ --s-vidrio-alto: var\\(${token}\\); \\}`));
    }
    expect(css).toContain(".s-vidrio-boton[data-alto] { height: var(--s-vidrio-alto); }");
  });

  it("el botón sin `type` no envía formularios; guardando queda deshabilitado, ocupado y con el anillo", () => {
    expect(conVidrio(<StudioButton>Guardar</StudioButton>)).toContain('type="button"');
    const h = conVidrio(<StudioButton loading>Guardar</StudioButton>);
    expect(h).toMatch(/<button[^>]*\sdisabled=""/);
    expect(h).toContain('aria-busy="true"');
    expect(h).toContain('<span class="s-vidrio-gira" aria-hidden="true"></span>');
  });

  it("`ghost` y `link` no llevan vidrio: siguen siendo el botón de siempre", () => {
    for (const variant of ["ghost", "link"] as const) {
      expect(conVidrio(<StudioButton variant={variant}>Ver</StudioButton>)).toBe(html(<Button variant={variant}>Ver</Button>));
    }
  });

  it("StudioTabs conserva los data-testid de Segmented y usa la lente de Studio", () => {
    const h = conVidrio(
      <StudioTabs value="mes" onChange={nada} options={[...OPCIONES]} aria-label="Período" data-testid="periodo" />,
    );
    expect(h).toContain('data-testid="periodo"');
    expect(h).toContain('data-testid="periodo-semana"');
    expect(h).toContain('data-testid="periodo-mes"');
    expect(h).toContain('<span class="s-vidrio-cuenta">7</span>');
    expect(h).toContain("bg-[var(--s-lens)]");
    expect(h).toContain("Período");
  });

  it("con una opción deshabilitada StudioTabs vuelve a Segmented (la librería no deshabilita pestañas)", () => {
    const options = [{ value: "a", label: "A" }, { value: "b", label: "B", disabled: true }];
    expect(conVidrio(<StudioTabs value="a" onChange={nada} options={options} />)).toBe(
      html(<Segmented value="a" onChange={nada} options={options} />),
    );
    expect(conVidrio(<StudioTabs value="a" onChange={nada} options={options.slice(0, 1)} disabled />)).toBe(
      html(<Segmented value="a" onChange={nada} options={options.slice(0, 1)} disabled />),
    );
  });

  it("StudioKpi: superficie por defecto, tinta solo si es el destacado; conserva testId y cifra", () => {
    const comun = conVidrio(<StudioKpi label="Sin rutina" value={3} testId="kpi" valueTestId="kpi-valor" tone="danger" />);
    expect(comun).toContain('data-testid="kpi"');
    expect(comun).toContain('data-testid="kpi-valor"');
    expect(comun).toContain("bg-[var(--s-surface)] text-[var(--s-fg)]");
    expect(comun).toContain("s-vidrio-kpi--peligro");
    expect(comun).not.toContain("s-vidrio-kpi--tinta");
    const tinta = conVidrio(<StudioKpi label="Entrenamientos" value={86} destacado />);
    expect(tinta).toContain("bg-[var(--s-primary)] text-[var(--s-on-primary)]");
    expect(tinta).toContain("s-vidrio-kpi--tinta");
    expect(tinta).toContain("86");
  });

  it("StudioKpi con acción es un botón accesible por teclado", () => {
    const h = conVidrio(<StudioKpi label="Adherencia" value="72 %" onClick={nada} />);
    expect(h).toMatch(/role="button"/);
    expect(h).toMatch(/tabindex="0"/);
  });

  it("StudioInput y StudioSelect conservan nombre accesible, valor y data-testid", () => {
    const campo = conVidrio(
      <StudioInput busqueda aria-label="Buscar alumno" placeholder="Buscar" value="ana" onValueChange={nada} data-testid="busca" />,
    );
    expect(campo).toContain('aria-label="Buscar alumno"');
    expect(campo).toContain('value="ana"');
    expect(campo).toContain('data-testid="busca"');
    expect(campo).toContain("s-vidrio");
    const selector = conVidrio(
      <StudioSelect aria-label="Qué lista ver" value="grupos" onValueChange={nada} options={LISTAS} data-testid="lista" />,
    );
    expect(selector).toContain('data-testid="lista"');
    expect(selector).toContain('<span class="sr-only">Qué lista ver</span>');
    expect(selector).toContain("Grupos");
    expect(selector).toContain("s-vidrio-caja--llena");
  });

  it("StudioSearch dibuja el buscador de vidrio en lugar del que recibe", () => {
    const h = conVidrio(
      <StudioSearch label="Buscar" placeholder="Buscar alumno o rutina…" layers={[]} onAction={nada}>
        <SearchInput aria-label="Buscar" data-testid="buscador-clasico" />
      </StudioSearch>,
    );
    expect(h).not.toContain("buscador-clasico");
    expect(h).toContain("Buscar alumno o rutina…");
    expect(h).toContain("s-vidrio");
  });

  it("StudioRowActions no monta un vidrio por fila: en reposo queda un botón con el nombre del grupo", () => {
    const h = conVidrio(
      <StudioRowActions aria-label="Acciones para la fila" acciones={acciones()} menu={menu()} data-testid="fila" />,
    );
    expect(h).toContain('data-testid="fila"');
    expect(h).not.toContain("data-montado");
    expect(h.match(/<button\b/g)).toHaveLength(1);
    expect(h).toContain('aria-label="Acciones para la fila"');
    expect(h).toContain("--s-vidrio-n:2");
  });

  it("StudioRowActions con `siempre` monta el grupo: cada acción con su nombre y su data-testid", () => {
    const h = conVidrio(
      <StudioRowActions siempre aria-label="Acciones para la fila" acciones={acciones()} menu={menu()} data-testid="fila" />,
    );
    expect(h).toContain('data-montado="true"');
    expect(h).toContain('aria-label="Acciones para la fila"');
    expect(h).toContain('data-testid="fila-resolver"');
    expect(h).toContain("Resolver");
    expect(h).toContain('aria-label="Más acciones"');
  });

  it("la hoja del vidrio sale en el HTML una sola vez, por más piezas que haya", () => {
    const h = conVidrio(
      <>
        <StudioButton>Guardar</StudioButton>
        <StudioButton variant="outline">Cancelar</StudioButton>
        <StudioKpi label="Entrenamientos" value={86} />
        <StudioToaster />
      </>,
    );
    expect(h.match(/<style[^>]*data-href="gozster-vidrio"/g)).toHaveLength(1);
    expect(h).toContain(":where(.s-vidrio, .s-vidrio *)");
  });

  it("StudioMenu y StudioToaster abren el ámbito del vidrio", () => {
    const m = conVidrio(
      <StudioMenu>
        <StudioMenuTrigger data-testid="filtro">Actividad</StudioMenuTrigger>
        <StudioMenuContent>
          <StudioMenuItem onSelect={nada}>Mostrar todas</StudioMenuItem>
        </StudioMenuContent>
      </StudioMenu>,
    );
    expect(m).toContain("s-vidrio s-vidrio-caja");
    expect(m).toContain('data-testid="filtro"');
    expect(m).toContain("Actividad");
    expect(conVidrio(<StudioToaster titulo="Avisos" />)).toContain("s-vidrio s-vidrio-avisos");
  });
});

describe("Vidrio de Studio · Fase 1 · clases de los envoltorios", () => {
  const DIR = path.join(process.cwd(), "src/components/coach/glass");
  const archivos = [
    ...fs.readdirSync(DIR).map((f) => path.join(DIR, f)),
    ...fs.readdirSync(path.join(DIR, "vidrio")).map((f) => path.join(DIR, "vidrio", f)),
  ].filter((f) => f.endsWith(".tsx"));
  const css = leerCssStudioV3().replace(/\/\*[\s\S]*?\*\//g, "");
  const definidas = new Set((css.match(/\.s-[a-z0-9]+(?:(?:__|--|-)[a-z0-9]+)*/g) ?? []).map((c) => c.slice(1)));

  it("toda clase s-* que escriben existe en las hojas de Studio (la del ámbito, en la hoja del vidrio)", () => {
    const faltan = new Set<string>();
    for (const archivo of archivos) {
      const src = fs.readFileSync(archivo, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
      for (const literal of src.match(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? []) {
        for (const clase of literal.match(/(?<![\w-])s-[a-z0-9]+(?:(?:__|--|-)[a-z0-9]+)*/g) ?? []) {
          if (clase !== "s-vidrio" && !definidas.has(clase)) faltan.add(`${path.basename(archivo)}: ${clase}`);
        }
      }
    }
    expect(archivos.length).toBeGreaterThanOrEqual(12);
    expect([...faltan].sort()).toEqual([]);
  });
});
