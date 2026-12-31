import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/equipo",
}));

import { AltaExitosaResumen } from "@/components/coach/alta-alumno/alta-exitosa-resumen";
import { FormularioInvitar } from "@/components/coach/organizacion/invitar-miembro";
import { EquipoVista, type EquipoVistaProps } from "@/components/coach/organizacion/equipo-studio";
import type { AccionesMiembro } from "@/components/coach/organizacion/opciones-miembro";
import { permisosStudio } from "@/lib/permisos-org";
import type { MiembroEquipo } from "@/services/organizacion-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

afterEach(() => vi.restoreAllMocks());

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });

const ALTA = {
  alumno_id: "al-1",
  email: "ana@ficticio.ar",
  password_temporal: "Tmp-1234",
  email_enviado: false,
  mensaje: "Cuenta creada.",
};

describe("GOZS-1850 · 11 Alta · próximos pasos", () => {
  it("título en voz del coach con el nombre y pasos con marca y estado", () => {
    const r = render(<AltaExitosaResumen alta={ALTA} nombre="Ana Fernández" />);
    const pasos = r.getByTestId("alta-proximos-pasos");
    expect(pasos.textContent).toContain("¡Ana Fernández ya está en tu equipo!");
    expect(pasos.textContent).toContain("Quedan 2 pasos para que pueda entrenar.");
    expect(r.getByTestId("alta-paso-crear").getAttribute("data-estado")).toBe("hecho");
    expect(r.getByTestId("alta-paso-crear").textContent).toContain("Hecho");
    expect(r.getByTestId("alta-paso-acceso").getAttribute("aria-current")).toBe("step");
    expect(r.getByTestId("alta-paso-rutina").textContent).toContain("(pendiente)");
    // Las credenciales siguen debajo: el paso actual es compartirlas.
    expect(r.getByTestId("alta-copiar-email")).toBeTruthy();
  });

  it("sin nombre el título no inventa uno", () => {
    const r = render(<AltaExitosaResumen alta={ALTA} nombre="   " />);
    expect(r.getByTestId("alta-proximos-pasos").textContent).toContain("¡Ya está en tu equipo!");
  });
});

const HEAD: MiembroEquipo = { perfilId: "hc-a", nombre: "Gonzalo Sosa", email: "g@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: true, alumnos: 38 };
const COACH: MiembroEquipo = { perfilId: "co-n", nombre: "Nico Gómez", email: "n@ficticio.ar", rol: "COACH", veFinanzas: false, tambienEntrena: false, alumnos: 14 };

function vista(extra: Partial<EquipoVistaProps> = {}): EquipoVistaProps {
  return {
    estado: "listo",
    datos: { miembros: [HEAD, COACH], invitaciones: [{ id: "i1", email: "pablo@ficticio.ar", rol: "COACH" }], pedidos: [], avisos: [] },
    permisos: permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false }),
    orgNombre: "GOZS",
    yoId: "hc-a",
    sinConexion: false,
    ahora: Date.parse("2026-12-27T12:00:00Z"),
    catalogoHabilitado: true,
    onReintentar: vi.fn(),
    onInvitar: vi.fn(() => ok(null)),
    onInvitado: vi.fn(),
    onDescartarAviso: vi.fn(),
    onFijarCatalogo: vi.fn(),
    acciones: {} as AccionesMiembro,
    ...extra,
  };
}

describe("GOZS-1850 · 12 Equipo · acceso", () => {
  it("cada fila: iniciales, rol en segunda línea y estado con ícono y texto", () => {
    const r = render(<EquipoVista {...vista()} />);
    const fila = r.getByTestId("equipo-fila-co-n");
    expect(fila.querySelector(".s-avatar")?.textContent).toBe("NG");
    expect(fila.textContent).toContain("Coach · Entrena · 14 alumnos · Sin finanzas");
    const estado = r.getByTestId("equipo-estado-co-n");
    expect(estado.textContent).toBe("Activo");
    expect(estado.querySelector("svg")).toBeTruthy();
    const inv = r.getByTestId("equipo-invitacion-i1");
    expect(inv.textContent).toContain("pablo@ficticio.ar");
    expect(inv.textContent).toContain("Coach");
    expect(inv.querySelector(".s-chip--aviso svg")).toBeTruthy();
    expect(inv.querySelector(".s-chip--aviso")?.textContent).toBe("Invitación pendiente");
  });

  it("error con botón Reintentar de 44 px, vacío con ayuda y sin conexión con ícono", () => {
    const onReintentar = vi.fn();
    const err = render(<EquipoVista {...vista({ estado: "error", onReintentar })} />);
    expect(err.getByTestId("equipo-error").getAttribute("role")).toBe("alert");
    const boton = err.getByTestId("equipo-reintentar");
    expect(boton.textContent).toContain("Reintentar");
    fireEvent.click(boton);
    expect(onReintentar).toHaveBeenCalledTimes(1);
    const vacio = render(<EquipoVista {...vista({ datos: { miembros: [], invitaciones: [], pedidos: [], avisos: [] } })} />);
    expect(vacio.getByTestId("equipo-vacio").textContent).toContain("Sumá a un coach para repartir los alumnos.");
    const off = render(<EquipoVista {...vista({ sinConexion: true })} />);
    expect(off.getByTestId("equipo-sin-conexion").querySelector("svg")).toBeTruthy();
  });
});

describe("GOZS-1850 · 13 Equipo · invitar", () => {
  it("ayuda bajo el campo y error de campo con correo incompleto, sin enviar", async () => {
    const onInvitar = vi.fn(() => ok(null));
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={vi.fn()} onCancelar={vi.fn()} />);
    expect(r.container.textContent).toContain("Le enviamos un enlace por correo.");
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "ana@" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(onInvitar).not.toHaveBeenCalled();
    expect(r.container.textContent).toContain("Escribí un correo completo.");
    expect(r.getByTestId("invitar-email").getAttribute("aria-invalid")).toBe("true");
  });

  it("guardado fallido: aviso con Reintentar y el correo se conserva", async () => {
    const onInvitar = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { codigo: "x", mensaje: "Falló el servidor." } })
      .mockResolvedValueOnce({ ok: true, data: null });
    const onListo = vi.fn();
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={onListo} onCancelar={vi.fn()} />);
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "Ana@Ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    const aviso = r.getByTestId("invitar-error-envio");
    expect(aviso.getAttribute("role")).toBe("alert");
    expect(aviso.textContent).toContain("No se pudo enviar la invitación");
    expect(aviso.textContent).toContain("Tu correo sigue acá.");
    expect((r.getByTestId("invitar-email") as HTMLInputElement).value).toBe("Ana@Ficticio.ar");
    await fireEvent.click(r.getByTestId("invitar-reintentar"));
    expect(onInvitar).toHaveBeenCalledTimes(2);
    expect(onListo).toHaveBeenCalledWith("ana@ficticio.ar", true);
  });

  it("sin conexión: aviso con ícono y envío deshabilitado", () => {
    const r = render(<FormularioInvitar onInvitar={vi.fn()} onListo={vi.fn()} onCancelar={vi.fn()} sinConexion />);
    expect(r.getByTestId("invitar-sin-conexion").querySelector("svg")).toBeTruthy();
    expect(r.getByTestId("invitar-enviar").hasAttribute("disabled")).toBe(true);
  });
});

describe("GOZS-1850 · hoja 20 sin literales", () => {
  it("sin hex, rgba ni px; todo selector dentro del tema", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "src/app/(coach)/studio/v3/20-alta-equipo-v10.css"), "utf8");
    const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(sinComentarios).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(sinComentarios).not.toMatch(/rgba?\(/);
    expect(sinComentarios).not.toMatch(/\d+px\b/);
    expect(sinComentarios).toMatch(/min-height: 2\.75rem/);
  });
});
