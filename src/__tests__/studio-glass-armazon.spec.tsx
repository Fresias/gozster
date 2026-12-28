import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it } from "vitest";
import {
  ProveedorVidrio,
  StudioIconButton,
  StudioRail,
  StudioThemeToggle,
  precargarVidrio,
  type StudioRailProps,
} from "@/components/coach/glass";
import { IconButton } from "@/components/ui/icon-button";
import { Calendar, CreditCard, Home, MessageSquare, Smartphone } from "@/components/ui/icons";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { leerCssStudioV3 } from "./helpers/studio-v3-css";

/**
 * Vidrio de Studio (Liquid Glass) · Fase 2 · Armazón.
 *
 * El riel de íconos y la barra superior de vidrio reemplazan a la barra lateral y al encabezado
 * solo con el vidrio prendido. Apagado, el armazón es el de siempre: `StudioRail` dibuja sus hijos
 * (la barra lateral) y los botones del encabezado son los componentes de siempre.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const conVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo>{nodo}</ProveedorVidrio>);
const sinVidrio = (nodo: React.ReactElement) => html(<ProveedorVidrio activo={false}>{nodo}</ProveedorVidrio>);
const nada = () => {};
const leer = (ruta: string) => fs.readFileSync(path.resolve(process.cwd(), ruta), "utf8");

const riel = (extra: Partial<StudioRailProps> = {}): Omit<StudioRailProps, "children"> => ({
  grupos: [
    {
      rotulo: "Alumnos",
      destinos: [{ id: "inicio", etiqueta: "Inicio", icono: <Home />, activo: true, onSelect: nada }],
    },
    {
      rotulo: "Negocio",
      destinos: [
        { id: "agenda", etiqueta: "Agenda", icono: <Calendar />, onSelect: nada },
        {
          id: "cobros",
          etiqueta: "Cobros",
          icono: <CreditCard />,
          cuenta: 3,
          alerta: true,
          "aria-label": "Cobros, 3 cuotas vencidas",
          onSelect: nada,
          "data-testid": "sidebar-cobros-link",
        },
      ],
    },
  ],
  pie: [{ id: "alumno", etiqueta: "Vista del alumno", icono: <Smartphone />, onSelect: nada }],
  cuenta: { iniciales: "CO", nombre: "coach", detalle: "coach@gozster.test", estado: "Sincronizado", onCerrarSesion: nada },
  fijo: false,
  onFijoChange: nada,
  puedeFijar: true,
  ...extra,
});
const LADO = <aside className="s-lado">barra lateral de siempre</aside>;

beforeAll(async () => {
  await precargarVidrio();
});

describe("Vidrio de Studio · Fase 2 · con el vidrio apagado el armazón es el de siempre", () => {
  it("StudioRail dibuja sus hijos y nada más", () => {
    expect(sinVidrio(<StudioRail {...riel()}>{LADO}</StudioRail>)).toBe(html(LADO));
  });

  it.each([
    ["contorno", { variant: "outline" }],
    ["sin cuerpo", {}],
    ["chico y redondo", { size: "sm", shape: "round" }],
  ] as const)("StudioIconButton (%s) es IconButton", (_, props) => {
    const hijo = <MessageSquare className="s-ic s-ic-20" aria-hidden="true" />;
    expect(sinVidrio(<StudioIconButton aria-label="Mensajes" data-testid="topbar-mensajes-btn" {...props}>{hijo}</StudioIconButton>)).toBe(
      html(<IconButton aria-label="Mensajes" data-testid="topbar-mensajes-btn" {...props}>{hijo}</IconButton>),
    );
  });

  it("StudioThemeToggle es ThemeToggle", () => {
    expect(sinVidrio(<StudioThemeToggle />)).toBe(html(<ThemeToggle />));
  });
});

describe("Vidrio de Studio · Fase 2 · con el vidrio prendido", () => {
  it("el riel reemplaza a la barra lateral y conserva navegación, nombres y data-testid", () => {
    const salida = conVidrio(<StudioRail {...riel()}>{LADO}</StudioRail>);
    expect(salida).not.toContain("barra lateral de siempre");
    expect(salida).toMatch(/<aside[^>]*class="s-vidrio s-lado s-rielv"/);
    // Una sola navegación, con el nombre de siempre; cada grupo es una barra de botones con su nombre.
    expect(salida.match(/<nav /g)).toHaveLength(1);
    expect(salida).toContain('<nav aria-label="Navegación Coach Studio"');
    for (const nombre of ["Alumnos", "Negocio", "Otras vistas"]) {
      expect((salida.match(/<div[^>]*role="toolbar"[^>]*>/g) ?? []).some((d) => d.includes(`aria-label="${nombre}"`)), nombre).toBe(true);
    }
    // Cada destino se nombra con su palabra; el activo es la página actual.
    expect(salida).toMatch(/<button[^>]*aria-label="Inicio"[^>]*aria-current="page"/);
    expect(salida).toMatch(/<button[^>]*aria-label="Agenda"/);
    expect(salida).not.toMatch(/<button[^>]*aria-label="Agenda"[^>]*aria-current/);
    // La cuenta se dice en el nombre; el número dibujado es decorativo.
    expect(salida).toMatch(/<button[^>]*aria-label="Cobros, 3 cuotas vencidas"[^>]*data-testid="sidebar-cobros-link"/);
    expect(salida).toMatch(/<span class="s-rielv__n s-rielv__n--alerta" aria-hidden="true">3<\/span>/);
    // Menú de cuenta y botón para fijar los nombres.
    expect(salida).toContain('data-testid="studio-account-menu"');
    expect(salida).toMatch(/<button[^>]*aria-label="Menú de cuenta"/);
    expect(salida).toMatch(/<button[^>]*aria-pressed="false"[^>]*aria-label="Fijar nombres"[^>]*data-testid="sidebar-toggle-btn"/);
  });

  it("un destino con dirección es un enlace de verdad, con su nombre, su palabra y su data-testid", () => {
    const salida = conVidrio(
      <StudioRail
        {...riel({
          grupos: [
            {
              rotulo: "Alumnos",
              destinos: [
                { id: "inicio", etiqueta: "Inicio", icono: <Home />, activo: true, href: "/studio", onSelect: nada },
                { id: "cobros", etiqueta: "Cobros", icono: <CreditCard />, href: "/studio/cobros", onSelect: nada, "data-testid": "sidebar-cobros-link" },
              ],
            },
          ],
        })}
      >
        {LADO}
      </StudioRail>,
    );
    const enlaces = salida.match(/<a [^>]*>/g) ?? [];
    const cobros = enlaces.find((a) => a.includes('href="/studio/cobros"'));
    expect(cobros).toContain('aria-label="Cobros"');
    expect(cobros).toContain('data-testid="sidebar-cobros-link"');
    expect(cobros).not.toMatch(/ (type|role)=/);
    expect(enlaces.find((a) => a.includes('href="/studio"'))).toContain('aria-current="page"');
    expect(salida).not.toMatch(/<button[^>]*aria-label="(Inicio|Cobros)"/);
  });

  it("con los nombres fijos lo dice el botón y el riel queda abierto", () => {
    const salida = conVidrio(<StudioRail {...riel({ fijo: true })}>{LADO}</StudioRail>);
    expect(salida).toMatch(/<aside[^>]*data-fijo="true"/);
    expect(salida).toMatch(/<button[^>]*aria-pressed="true"[^>]*aria-label="Ocultar nombres"/);
    expect(salida).toContain("--glass-open:1");
  });

  it("sin lugar para fijarlos (menos de 1 024 px) no hay botón y el riel no se abre", () => {
    const salida = conVidrio(<StudioRail {...riel({ fijo: true, puedeFijar: false })}>{LADO}</StudioRail>);
    expect(salida).not.toContain('data-testid="sidebar-toggle-btn"');
    expect(salida).toMatch(/<aside[^>]*data-fijo="false"/);
  });

  it("el botón de ícono con contorno es vidrio; el que no tiene cuerpo queda como está", () => {
    const hijo = <MessageSquare aria-hidden="true" />;
    const contorno = conVidrio(<StudioIconButton variant="outline" aria-label="Mensajes" data-testid="topbar-mensajes-btn">{hijo}</StudioIconButton>);
    expect(contorno).toMatch(/<button[^>]*data-glass-host/);
    expect(contorno).toContain('aria-label="Mensajes"');
    expect(contorno).toContain('data-testid="topbar-mensajes-btn"');
    expect(conVidrio(<StudioIconButton aria-label="Cerrar">{hijo}</StudioIconButton>)).toBe(
      html(<IconButton aria-label="Cerrar">{hijo}</IconButton>),
    );
  });

  it("el cambio de tema conserva nombre, data-testid y data-theme", () => {
    const salida = conVidrio(<StudioThemeToggle />);
    expect(salida).toMatch(/<button[^>]*data-glass-host/);
    expect(salida).toContain('data-testid="theme-toggle"');
    expect(salida).toContain('aria-label="Cambiar a Modo Día"');
    expect(salida).toContain('data-theme="dark"');
  });
});

describe("Vidrio de Studio · Fase 2 · el armazón", () => {
  const armazon = fuentePantalla("studio-shell.tsx");
  const css = leerCssStudioV3();

  it("la barra lateral de siempre sigue en el armazón, como hijo del riel", () => {
    const desde = armazon.indexOf("<StudioRail");
    const hasta = armazon.indexOf("</StudioRail>");
    expect(desde).toBeGreaterThan(-1);
    expect(armazon.slice(desde, hasta)).toContain("<BarraLateral\n");
    const barra = leer("src/components/coach/armazon/barra-lateral.tsx");
    expect(barra).toContain('return (\n    <aside className="s-lado hidden md:flex flex-col">');
    expect(barra).toContain('data-testid="sidebar-toggle-btn"');
  });

  it("los atributos del riel de vidrio solo se escriben con el vidrio prendido", () => {
    expect(armazon).toContain('data-riel={vidrio ? "vidrio" : undefined}');
    expect(armazon).toMatch(/data-fijo=\{vidrio \? [^:]+ : undefined\}/);
    expect(armazon).toContain('vidrio && "s-cab--vidrio"');
    // La ficha abierta solo se lee de la URL para el riel con el vidrio prendido (GOZS-1297).
    expect(armazon).toContain("<ConFichaUrlMontado enStudio={vidrio && isStudioActive}>");
  });

  it("el riel mide 76 px y, con los nombres fijos desde 1 024 px, 232", () => {
    expect(css).toMatch(/\.s-app\[data-riel="vidrio"\]\s*\{\s*--s-lado:\s*76px;/);
    expect(css).toMatch(
      /@media \(min-width: 1024px\)\s*\{\s*\.theme-studio\[data-v3\] \.s-app\[data-riel="vidrio"\]\[data-fijo="true"\]\s*\{\s*--s-lado:\s*232px;/,
    );
  });

  it("la barra superior de vidrio no tiene fondo propio", () => {
    expect(css).toMatch(/\.s-cab--vidrio\[data-scroll="true"\]\s*\{\s*background:\s*transparent;/);
  });
});
