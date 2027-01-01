import fs from "node:fs";
import path from "node:path";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/equipo",
}));

import { PrimerCobroTarjeta } from "@/components/coach/organizacion/primer-cobro-tarjeta";
import { EquipoVista, type EquipoVistaProps } from "@/components/coach/organizacion/equipo-studio";
import { permisosStudio } from "@/lib/permisos-org";
import { ALUMNOS_AVISO_PRIMER_COBRO, muestraPrimerCobro, PRECIO_PRIMER_COBRO_ARS, textoPrecioArs } from "@/lib/precio-studio";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { partesCssStudioV3 } from "@/__tests__/helpers/studio-v3-css";

const base = { estado: "listo" as const, sinConexion: false, onReintentar: vi.fn() };

describe("GOZS-1865 · monto del primer cobro", () => {
  it("la constante única vale 3000 y se lee «$3.000 ARS» con el formato del GLOSSARY", () => {
    expect(PRECIO_PRIMER_COBRO_ARS).toBe(3000);
    expect(textoPrecioArs(3000)).toBe("$3.000 ARS");
    expect(textoPrecioArs(25000)).toBe("$25.000 ARS");
  });

  it("sin monto válido no inventa «$0 ARS»", () => {
    expect(textoPrecioArs(null)).toBeNull();
    expect(textoPrecioArs(0)).toBeNull();
    expect(textoPrecioArs(-1)).toBeNull();
    expect(textoPrecioArs(Number.NaN)).toBeNull();
  });
});

describe("GOZS-1865 · tarjeta Primer cobro", () => {
  it("GIVEN la tarjeta WHEN se muestra THEN dice «$3.000 ARS» y la línea de tiempo de Duet", () => {
    const r = render(<PrimerCobroTarjeta {...base} />);
    expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
    const pasos = r.getByTestId("primer-cobro-linea").querySelectorAll("li");
    expect([...pasos].map((li) => li.querySelector(".s-t-strong")?.textContent)).toEqual([
      "Hasta 3 alumnos",
      "Primer cobro, al sumar tu 4.º alumno",
      "Cobros siguientes",
    ]);
    expect(r.getByTestId("primer-cobro").textContent).toContain("Cómo funciona tu primer cobro");
  });

  it("el monto sale de la prop/constante, no de un literal: otro monto se ve tal cual", () => {
    const r = render(<PrimerCobroTarjeta {...base} monto={4500} />);
    expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$4.500 ARS");
  });

  it("no inventa unidad: no dice «por alumno» ni «al mes»", () => {
    const texto = render(<PrimerCobroTarjeta {...base} />).getByTestId("primer-cobro").textContent ?? "";
    expect(texto).not.toMatch(/por alumno|al mes/i);
  });

  it("carga: esqueleto ocupado, sin monto", () => {
    const r = render(<PrimerCobroTarjeta {...base} estado="cargando" />);
    expect(r.getByTestId("primer-cobro-cargando").getAttribute("aria-busy")).toBe("true");
    expect(r.queryByTestId("primer-cobro-monto")).toBeNull();
  });

  it("vacío: sin monto definido muestra que todavía no hay fecha de cobro", () => {
    const r = render(<PrimerCobroTarjeta {...base} monto={null} />);
    expect(r.getByTestId("primer-cobro-vacio").textContent).toContain("Todavía no hay fecha de cobro");
    expect(r.queryByTestId("primer-cobro-monto")).toBeNull();
  });

  it("error: aviso con Reintentar que llama al contenedor", () => {
    const onReintentar = vi.fn();
    const r = render(<PrimerCobroTarjeta {...base} estado="error" onReintentar={onReintentar} />);
    expect(r.getByTestId("primer-cobro-error").textContent).toContain("No pudimos cargar el plan");
    fireEvent.click(r.getByTestId("primer-cobro-reintentar"));
    expect(onReintentar).toHaveBeenCalledTimes(1);
    expect(r.queryByTestId("primer-cobro-monto")).toBeNull();
  });

  it("sin conexión: avisa y sigue mostrando lo último guardado", () => {
    const r = render(<PrimerCobroTarjeta {...base} sinConexion />);
    expect(r.getByTestId("primer-cobro-sin-conexion").textContent).toContain("Sin conexión");
    expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });
});

function vista(extra: Partial<EquipoVistaProps> = {}): EquipoVistaProps {
  return {
    estado: "listo",
    // GOZS-1879: la tarjeta aparece desde el 3.er alumno activo; por defecto, el umbral justo.
    datos: { miembros: [], totalAlumnos: 3, invitaciones: [], pedidos: [], avisos: [] },
    permisos: permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false }),
    orgNombre: "GOZS",
    yoId: "hc-a",
    sinConexion: false,
    ahora: 0,
    catalogoHabilitado: true,
    onReintentar: vi.fn(),
    onInvitar: vi.fn(),
    onInvitado: vi.fn(),
    onDescartarAviso: vi.fn(),
    onFijarCatalogo: vi.fn(),
    acciones: {} as EquipoVistaProps["acciones"],
    ...extra,
  };
}

describe("GOZS-1865 · Primer cobro en Equipo", () => {
  it("el head coach ve la tarjeta con «$3.000 ARS»", () => {
    expect(render(<EquipoVista {...vista()} />).getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });

  it("el coach no la ve", () => {
    const r = render(<EquipoVista {...vista({ permisos: permisosStudio({ esSuperadmin: false, rol: "COACH", veFinanzas: false }) })} />);
    expect(r.queryByTestId("primer-cobro")).toBeNull();
  });

  it("mientras carga Equipo, la tarjeta muestra su esqueleto", () => {
    expect(render(<EquipoVista {...vista({ estado: "cargando" })} />).getByTestId("primer-cobro-cargando")).toBeTruthy();
  });

  it("con error o sin conexión no repite el aviso de la página", () => {
    expect(render(<EquipoVista {...vista({ estado: "error" })} />).queryByTestId("primer-cobro")).toBeNull();
    const off = render(<EquipoVista {...vista({ sinConexion: true })} />);
    expect(off.getByTestId("equipo-sin-conexion")).toBeTruthy();
    expect(off.queryByTestId("primer-cobro-sin-conexion")).toBeNull();
    expect(off.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });
});

const HEAD = permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false });
const conTotal = (totalAlumnos: number | null, extra: Partial<EquipoVistaProps> = {}) =>
  vista({ datos: { miembros: [], totalAlumnos, invitaciones: [], pedidos: [], avisos: [] }, ...extra });

describe("GOZS-1879 · regla de visibilidad de Primer cobro", () => {
  it("umbral: 3 alumnos activos", () => {
    expect(ALUMNOS_AVISO_PRIMER_COBRO).toBe(3);
  });

  it("head coach: 2 no, 3 y 4 sí; sin total conocido, no", () => {
    expect(muestraPrimerCobro(true, 0)).toBe(false);
    expect(muestraPrimerCobro(true, 2)).toBe(false);
    expect(muestraPrimerCobro(true, 3)).toBe(true);
    expect(muestraPrimerCobro(true, 4)).toBe(true);
    expect(muestraPrimerCobro(true, null)).toBe(false);
    expect(muestraPrimerCobro(true, undefined)).toBe(false);
  });

  it("sin gestionar el equipo (coach, alumno) no se muestra aunque haya alumnos", () => {
    expect(muestraPrimerCobro(false, 3)).toBe(false);
    expect(muestraPrimerCobro(false, 50)).toBe(false);
  });

  it("los roles: head coach y superadmin gestionan el equipo; coach y alumno no", () => {
    const rol = (r: "HEAD_COACH" | "COACH" | "ALUMNO", esSuperadmin = false) =>
      permisosStudio({ esSuperadmin, rol: r, veFinanzas: false }).gestionarEquipo;
    expect(muestraPrimerCobro(rol("HEAD_COACH"), 3)).toBe(true);
    expect(muestraPrimerCobro(rol("COACH", true), 3)).toBe(true);
    expect(muestraPrimerCobro(rol("COACH"), 3)).toBe(false);
    expect(muestraPrimerCobro(rol("ALUMNO"), 3)).toBe(false);
  });
});

describe("GOZS-1879 · Primer cobro en Equipo según alumnos activos", () => {
  it("GIVEN un head coach con 2 alumnos activos WHEN abre Equipo THEN no ve la tarjeta", () => {
    const r = render(<EquipoVista {...conTotal(2)} />);
    expect(r.getByTestId("studio-equipo")).toBeTruthy();
    expect(r.queryByTestId("primer-cobro")).toBeNull();
  });

  it("GIVEN 2 alumnos WHEN da de alta el 3.º y vuelve a Equipo THEN ve la tarjeta con «$3.000 ARS»", () => {
    const r = render(<EquipoVista {...conTotal(2)} />);
    expect(r.queryByTestId("primer-cobro")).toBeNull();
    r.rerender(<EquipoVista {...conTotal(3)} />);
    expect(r.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });

  it("GIVEN 5 alumnos activos WHEN abre Equipo THEN sigue viendo la tarjeta", () => {
    expect(render(<EquipoVista {...conTotal(5)} />).getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });

  it("GIVEN 3 alumnos, uno en BAJA (la base informa 2 activos) WHEN abre Equipo THEN no ve la tarjeta", () => {
    expect(render(<EquipoVista {...conTotal(2)} />).queryByTestId("primer-cobro")).toBeNull();
  });

  it("sin el total de la base (lectura sin RPC) no la muestra: no adivina", () => {
    expect(render(<EquipoVista {...conTotal(null)} />).queryByTestId("primer-cobro")).toBeNull();
  });

  it("GIVEN un coach con 5 alumnos en la org WHEN abre Equipo THEN no ve la tarjeta", () => {
    const coach = permisosStudio({ esSuperadmin: false, rol: "COACH", veFinanzas: false });
    expect(render(<EquipoVista {...conTotal(5, { permisos: coach })} />).queryByTestId("primer-cobro")).toBeNull();
  });

  it("el superadmin en la vista del head coach la ve desde 3", () => {
    const sa = permisosStudio({ esSuperadmin: true, rol: "COACH", veFinanzas: false });
    expect(render(<EquipoVista {...conTotal(2, { permisos: sa })} />).queryByTestId("primer-cobro")).toBeNull();
    expect(render(<EquipoVista {...conTotal(3, { permisos: sa })} />).getByTestId("primer-cobro")).toBeTruthy();
  });

  it("estados: al releer con 3+ conserva el esqueleto; con error no se repite; sin conexión sigue con el monto", () => {
    expect(render(<EquipoVista {...conTotal(3, { estado: "cargando" })} />).getByTestId("primer-cobro-cargando")).toBeTruthy();
    expect(render(<EquipoVista {...conTotal(2, { estado: "cargando" })} />).queryByTestId("primer-cobro")).toBeNull();
    expect(render(<EquipoVista {...conTotal(3, { estado: "error" })} />).queryByTestId("primer-cobro")).toBeNull();
    const off = render(<EquipoVista {...conTotal(3, { sinConexion: true, permisos: HEAD })} />);
    expect(off.getByTestId("primer-cobro-monto").textContent).toBe("$3.000 ARS");
  });
});

describe("GOZS-1865 · hoja 29-primer-cobro.css", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../app/(coach)/studio/v3/29-primer-cobro.css"), "utf8");
  const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");

  it("no tiene hex, rgba ni px literales: todo con rem y tokens --s-*", () => {
    expect(sinComentarios).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(sinComentarios).not.toMatch(/rgba?\(/i);
    expect(sinComentarios).not.toMatch(/\d+(\.\d+)?px\b/);
    expect(sinComentarios).toMatch(/var\(--s-primary\)/);
  });

  it("marcas y Reintentar miden al menos 2,75 rem (44 px)", () => {
    expect(sinComentarios).toMatch(/\.s-cobro1__marca \{[^}]*width: 2\.75rem; height: 2\.75rem/);
    expect(sinComentarios).toMatch(/\.s-cobro1 \.s-aviso \.s-btn \{ min-height: 2\.75rem/);
  });

  it("declara su par de movimiento reducido y entra antes de 09-movimiento-reducido", () => {
    expect(sinComentarios).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*\.s-cobro1 \.s-esq \{ animation: none/);
    const partes = partesCssStudioV3().map((p) => path.basename(p));
    const i = partes.indexOf("29-primer-cobro.css");
    expect(i).toBeGreaterThan(-1);
    expect(i).toBeLessThan(partes.indexOf("09-movimiento-reducido.css"));
  });
});
