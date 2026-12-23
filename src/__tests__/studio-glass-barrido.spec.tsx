import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ProveedorVidrio,
  StudioAviso,
  StudioInput,
  StudioKpi,
  StudioMenu,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuTrigger,
  StudioRowActions,
  StudioSelect,
  precargarVidrio,
} from "@/components/coach/glass";
import { Check } from "@/components/ui/icons";
import { SearchInput } from "@/components/ui/search-input";
import { Select } from "@/components/ui/select";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Vidrio de Studio (Liquid Glass) · Fase 3 · Barrido por tipo de pieza.
 *
 * Las pantallas de Studio pasan a los envoltorios `Studio*`. Con el vidrio apagado el HTML es el de
 * siempre; con el vidrio prendido, la pieza de vidrio. Regla de rendimiento: lo que se repite por fila
 * o por tarjeta no lleva vidrio, salvo las acciones de la fila señalada.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const conVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>);
const sinVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo={false}>{nodo}</ProveedorVidrio>);
const nada = () => {};
const leer = (ruta: string) => fs.readFileSync(path.join(process.cwd(), ruta), "utf8");

const COACH = "src/components/coach";
const fuente = (archivo: string) => leer(`${COACH}/${archivo}`);

/** Todos los `.tsx` de las pantallas de Studio, sin la carpeta del vidrio. */
function pantallas(dir = COACH, salida: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
    const ruta = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (ruta !== `${COACH}/glass`) pantallas(ruta, salida);
    } else if (e.name.endsWith(".tsx")) salida.push(ruta);
  }
  return salida;
}

/** Tramos `.map( … )` de un archivo: lo que está adentro se dibuja una vez por elemento. */
function tramosRepetidos(src: string): Array<[number, number]> {
  const tramos: Array<[number, number]> = [];
  for (const m of src.matchAll(/\.map\(/g)) {
    let i = m.index + m[0].length;
    for (let nivel = 1; i < src.length && nivel > 0; i++) {
      if (src[i] === "(") nivel++;
      else if (src[i] === ")") nivel--;
    }
    tramos.push([m.index, i]);
  }
  return tramos;
}

beforeAll(async () => {
  await precargarVidrio();
});

describe("Fase 3 · envoltorios con la pieza de siempre como hijo", () => {
  const buscadorClasico = (
    <SearchInput value="" onChange={nada} placeholder="Buscar alumno" aria-label="Buscar alumno" data-testid="buscar" />
  );
  const selectorClasico = (
    <Select value="Todos" onChange={nada} aria-label="Filtrar por objetivo" data-testid="objetivo">
      <option value="Todos">Todos los objetivos</option>
    </Select>
  );

  it("StudioInput con hijo: apagado es el hijo tal cual; prendido, GlassInput con el mismo data-testid", () => {
    const campo = (
      <StudioInput busqueda value="" onValueChange={nada} placeholder="Buscar alumno" aria-label="Buscar alumno" data-testid="buscar">
        {buscadorClasico}
      </StudioInput>
    );
    expect(sinVidrio(campo)).toBe(html(buscadorClasico));
    const prendido = conVidrio(campo);
    expect(prendido).toContain("data-glass-host");
    expect(prendido).not.toContain("s-input-grupo");
    expect(prendido).toMatch(/<input[^>]*data-testid="buscar"/);
    expect(prendido).toMatch(/<input[^>]*aria-label="Buscar alumno"/);
  });

  it("StudioSelect con hijo: apagado es el <select> de siempre; prendido, GlassSelect", () => {
    const selector = (
      <StudioSelect
        value="Todos"
        onValueChange={nada}
        aria-label="Filtrar por objetivo"
        data-testid="objetivo"
        options={[{ value: "Todos", label: "Todos los objetivos" }]}
      >
        {selectorClasico}
      </StudioSelect>
    );
    expect(sinVidrio(selector)).toBe(html(selectorClasico));
    const prendido = conVidrio(selector);
    expect(prendido).toContain("data-glass-host");
    expect(prendido).not.toContain("<select");
    expect(prendido).toContain('data-testid="objetivo"');
  });

  it("StudioRowActions con hijo: apagado y en reposo dibuja las acciones de siempre", () => {
    const deSiempre = (
      <button type="button" data-testid="registrar-pago-btn">
        Registrar pago
      </button>
    );
    const fila = (
      <StudioRowActions
        nombres
        aria-label="Acciones para Martina Gómez"
        acciones={[{ id: "pago", etiqueta: "Registrar pago", icono: <Check />, onSelect: nada, "data-testid": "registrar-pago-btn" }]}
      >
        {deSiempre}
      </StudioRowActions>
    );
    expect(sinVidrio(fila)).toBe(html(deSiempre));
    // Prendido y sin señalar: no hay grupo de vidrio montado (regla de rendimiento), sigue el botón de siempre.
    const reposo = conVidrio(fila);
    expect(reposo).toContain(html(deSiempre));
    expect(reposo).not.toContain("data-glass-host");
    expect(reposo.match(/data-testid="registrar-pago-btn"/g)).toHaveLength(1);
    // La fila que lo pide (`siempre`) monta el grupo, con la palabra a la vista (`nombres`).
    const montada = conVidrio(React.cloneElement(fila, { siempre: true }));
    expect(montada).toContain("data-glass-host");
    expect(montada).toContain("--glass-open:1");
    expect(montada).toMatch(/<button[^>]*data-testid="registrar-pago-btn"/);
    expect(montada).not.toContain(html(deSiempre));
  });

  it("StudioRowActions: una acción deshabilitada llega deshabilitada al grupo de vidrio", () => {
    const montada = conVidrio(
      <StudioRowActions
        siempre
        aria-label="Acciones"
        acciones={[{ id: "pago", etiqueta: "Registrar pago", icono: <Check />, deshabilitada: true, onSelect: nada, "data-testid": "pago" }]}
      />,
    );
    expect(montada).toMatch(/<button[^>]*disabled=""[^>]*data-testid="pago"|<button[^>]*data-testid="pago"[^>]*disabled=""/);
  });

  it("StudioMenuTrigger con claseClasica: apagado lleva esas clases y ninguna más", () => {
    const menu = (
      <StudioMenu>
        <StudioMenuTrigger forma="icono" claseClasica="inline-flex h-9 w-9" aria-label="Más acciones" data-testid="mas">
          ···
        </StudioMenuTrigger>
        <StudioMenuContent>
          <StudioMenuItem onSelect={nada}>Editar perfil</StudioMenuItem>
        </StudioMenuContent>
      </StudioMenu>
    );
    const apagado = sinVidrio(menu);
    expect(apagado).toMatch(/<button[^>]*class="inline-flex h-9 w-9"/);
    expect(apagado).not.toContain("s-icon-btn");
    expect(apagado).not.toContain("claseClasica");
    const prendido = conVidrio(menu);
    expect(prendido).toContain("data-glass-host");
    expect(prendido).not.toContain("claseclasica");
    expect(prendido).not.toContain("inline-flex h-9 w-9");
  });

  it("StudioKpi: el contenido libre se dibuja debajo de la cifra, con y sin vidrio", () => {
    const kpi = (
      <StudioKpi destacado label="Cobrado" value="$800.000" testId="kpi">
        <p className="text-muted-foreground">$195.000 por cobrar</p>
      </StudioKpi>
    );
    const prendido = conVidrio(kpi);
    expect(prendido).toContain("s-vidrio-kpi--tinta");
    expect(prendido).toContain("$195.000 por cobrar");
    // Apagado es `KpiCard`, con el mismo contenido: es un solo indicador, no uno por modo.
    expect(sinVidrio(kpi)).toContain("$195.000 por cobrar");
    expect(sinVidrio(kpi)).not.toContain("s-vidrio");
  });
});

describe("Fase 3 · las pantallas usan los envoltorios", () => {
  const archivos = pantallas();
  const todo = archivos.map((ruta) => ({ ruta, src: leer(ruta) }));
  const cuenta = (patron: RegExp) => todo.reduce((n, { src }) => n + (src.match(patron)?.length ?? 0), 0);

  it("botones, pestañas e indicadores de página pasan por Studio*", () => {
    expect(cuenta(/<StudioButton\b/g)).toBeGreaterThan(150);
    expect(cuenta(/<StudioTabs\b/g)).toBeGreaterThanOrEqual(12);
    expect(cuenta(/<StudioKpi\b/g)).toBeGreaterThanOrEqual(21);
    expect(cuenta(/<StudioIconButton\b/g)).toBeGreaterThanOrEqual(5);
    // Un solo indicador: ninguna pantalla usa `KpiCard`, arma el suyo ni escribe la tarjeta `s-kpi` a mano.
    expect(cuenta(/\bKpiCard\b/g)).toBe(0);
    expect(cuenta(/["'`\s]s-kpi(?=["'`\s])/g)).toBe(0);
  });

  it("lo que se repite por fila no lleva vidrio: ningún Studio* dentro de un .map ni de una celda de tabla", () => {
    const enFila: string[] = [];
    for (const { ruta, src } of todo) {
      const tramos = tramosRepetidos(src);
      for (const m of src.matchAll(/<Studio(Button|IconButton|Tabs|Kpi|Select|Input|Menu)\b/g)) {
        if (tramos.some(([a, b]) => m.index > a && m.index < b)) enFila.push(`${ruta}: ${m[0]}`);
      }
    }
    expect(enFila).toEqual([]);
    // Celdas de tabla (Alumnos y Cobros): el único envoltorio es el de acciones de fila.
    for (const archivo of ["directorio/columnas-alumnos.tsx", "cobros-panel.tsx"]) {
      const src = fuente(archivo);
      for (const m of src.matchAll(/\bcell:\s*\(/g)) {
        const celda = src.slice(m.index, src.indexOf("\n      },\n", m.index));
        expect(celda, archivo).not.toMatch(/<Studio(Button|IconButton|Tabs|Kpi)\b/);
      }
    }
    // La tarjeta de rutina (una por rutina) y el bloque de clase de la agenda (uno por clase).
    const rutinas = fuente("rutinas-library.tsx");
    const tarjeta = rutinas.slice(rutinas.indexOf("const fila = ("), rutinas.indexOf("const renderEmptyState"));
    expect(tarjeta).toContain("<Button");
    expect(tarjeta).not.toContain("<StudioButton");
  });

  it("acciones de fila: Alumnos y Cobros montan el grupo de vidrio solo en la fila señalada", () => {
    const alumnos = fuente("directorio/columnas-alumnos.tsx");
    const cobros = fuente("cobros-panel.tsx");
    for (const src of [alumnos, cobros]) {
      expect(src.match(/<StudioRowActions\b/g)).toHaveLength(1);
      expect(src).not.toMatch(/<StudioRowActions[^>]*\bsiempre\b/);
    }
    // Las acciones de siempre quedan adentro: son el HTML con el vidrio apagado y el de las filas en reposo.
    expect(alumnos).toMatch(/<StudioRowActions[\s\S]*?<DropdownMenu[\s\S]*?<\/DropdownMenu>\s*<\/StudioRowActions>/);
    expect(cobros).toMatch(/<StudioRowActions[\s\S]*?data-testid="registrar-pago-btn"[\s\S]*?<\/DropdownMenu>\s*<\/StudioRowActions>/);
    // En Cobros la palabra queda a la vista («Registrar pago» no se esconde detrás de un ícono).
    expect(cobros).toMatch(/<StudioRowActions\s+nombres\b/);
  });

  it("un solo indicador de tinta por fila: siempre lo cobrado", () => {
    for (const [archivo, rotulo] of [
      ["business-kpi-strip.tsx", "Cobrado"],
      ["cobros-panel.tsx", "Cobrado"],
      ["studio-sankey-view.tsx", "Cobranza efectiva"],
    ] as const) {
      const src = fuente(archivo);
      expect(src.match(/^\s+destacado$/gm), archivo).toHaveLength(1);
      expect(src, archivo).toMatch(new RegExp(`destacado\\s+label="${rotulo}"`));
    }
  });

  it("buscadores de barra, filtro de objetivo y menú de la ficha", () => {
    // Un solo buscador: `StudioInput` ya dibuja `SearchInput` con el vidrio apagado, sin repetirlo en cada pantalla.
    for (const archivo of ["coach-studio-view.tsx", "cobros-panel.tsx", "rutinas-library.tsx", "ejercicios-library-tab.tsx", "gestion-alumnos.tsx"]) {
      expect(fuente(archivo), archivo).toMatch(/<StudioInput\s+busqueda/);
      expect(fuente(archivo), archivo).not.toContain("<SearchInput");
    }
    expect(fuente("cobros-panel.tsx")).toContain("inputRef={cobrosSearchRef}");
    expect(fuente("rutinas-library.tsx")).toMatch(/<StudioSelect[\s\S]*?data-testid="rutinas-objetivo-select"[\s\S]*?<Select[\s\S]*?<\/Select>\s*<\/StudioSelect>/);
    const ficha = fuente("student-detail.tsx");
    expect(ficha).toMatch(/<StudioMenuTrigger\s+forma="icono"\s+claseClasica="inline-flex h-9 w-9/);
    expect(ficha).toContain('data-testid="student-header-menu-trigger"');
    expect(ficha).not.toContain("DropdownMenuItem");
  });

  it("avisos flotantes: el de cada pantalla queda con el vidrio apagado; prendido los muestra el armazón", () => {
    const deSiempre = <div className="s-toasts">Rutina asignada</div>;
    const aviso = (
      <StudioAviso titulo="Rutina asignada" mensaje="Martina ya la ve en su app">
        {deSiempre}
      </StudioAviso>
    );
    expect(sinVidrio(aviso)).toBe(html(deSiempre));
    expect(conVidrio(aviso)).toBe("");
    // Etapa 4: ninguna pantalla dibuja su aviso; el armazón monta una sola región, con o sin vidrio.
    for (const archivo of ["coach-studio-view.tsx", "coach-dashboard-view.tsx", "studio-shell.tsx"]) {
      expect(fuente(archivo), archivo).not.toMatch(/<(?:StudioAviso|Toast)\b|className="s-toasts/);
    }
    expect(fuente("studio-shell.tsx").match(/<AvisosStudio \/>/g)).toHaveLength(1);
    expect(fuente("avisos-studio.tsx")).toContain('<StudioToaster titulo="Avisos" data-testid="studio-avisos" />');
  });

  it("el texto debajo de la cifra se lee sobre la tinta", () => {
    const css = leerCssStudioV3();
    expect(css).toMatch(/\.s-vidrio-kpi--tinta :is\(\.text-muted-foreground[^)]*\) \{ color: inherit; \}/);
  });
});
