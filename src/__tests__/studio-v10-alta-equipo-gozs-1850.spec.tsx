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
import { DarDeBajaDialog } from "@/components/coach/student-detail/dar-de-baja";
import { EnlaceAcceso } from "@/components/coach/enlace-acceso";
import { permisosStudio } from "@/lib/permisos-org";
import type { MiembroEquipo } from "@/services/organizacion-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ok = <T,>(data: T) => Promise.resolve({ ok: true as const, data });

const ALTA = {
  alumno_id: "al-1",
  email: "ana@ficticio.ar",
  password_temporal: "Tmp-1234",
  email_enviado: false,
  mensaje: "Cuenta creada.",
};

describe("GOZS-1850 · 11 Alta · próximos pasos", () => {
  // GOZS-1855: la lista de pasos es la del parche 05 (cuenta, acceso, rutina, cobro y cuestionario, con
  // «Seguir» y «Omitir pasos»); de la v10 queda el título en voz del coach con el nombre.
  it("título en voz del coach con el nombre y pasos con marca y estado", () => {
    const r = render(<AltaExitosaResumen alta={ALTA} nombre="Ana Fernández" />);
    expect(r.getByTestId("alta-titulo").textContent).toBe("¡Ana Fernández ya está en tu equipo!");
    const cuenta = r.getByTestId("alta-proximos-pasos-cuenta");
    expect(cuenta.getAttribute("data-estado")).toBe("hecho");
    expect(cuenta.querySelector("svg")).toBeTruthy();
    expect(r.getByTestId("alta-proximos-pasos-acceso").getAttribute("aria-current")).toBe("step");
    expect(r.getByTestId("alta-proximos-pasos-rutina").getAttribute("aria-current")).toBeNull();
    // Las credenciales siguen a la vista: el paso actual es compartirlas.
    expect(r.getByTestId("alta-copiar-email")).toBeTruthy();
  });

  it("sin nombre el título no inventa uno", () => {
    const r = render(<AltaExitosaResumen alta={ALTA} nombre="   " />);
    expect(r.getByTestId("alta-titulo").textContent).toBe("¡Ya está en tu equipo!");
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

  it("envío que no llegó: el motivo bajo el campo, el botón pasa a «Reintentar» y el correo se conserva", async () => {
    const onInvitar = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: { codigo: "red", mensaje: "No pudimos enviar la invitación." } })
      .mockResolvedValueOnce({ ok: true, data: null });
    const onListo = vi.fn();
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={onListo} onCancelar={vi.fn()} />);
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "Ana@Ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(r.container.textContent).toContain("No pudimos enviar la invitación.");
    expect(r.getByTestId("invitar-enviar").textContent).toBe("Reintentar");
    expect((r.getByTestId("invitar-email") as HTMLInputElement).value).toBe("Ana@Ficticio.ar");
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(onInvitar).toHaveBeenCalledTimes(2);
    expect(onListo).toHaveBeenCalledWith("ana@ficticio.ar", true);
  });

  it("sin conexión: aviso con ícono y envío deshabilitado", () => {
    const r = render(<FormularioInvitar onInvitar={vi.fn()} onListo={vi.fn()} onCancelar={vi.fn()} sinConexion />);
    expect(r.getByTestId("invitar-sin-conexion").querySelector("svg")).toBeTruthy();
    expect(r.getByTestId("invitar-enviar").hasAttribute("disabled")).toBe(true);
  });
});

describe("GOZS-1850 · 14 Bajas · oferta de retención", () => {
  const HECHOS = [
    { rotulo: "Cuota", valor: "$45.000" },
    { rotulo: "Sesiones", valor: "32" },
  ];
  const oferta = (onConfirmar: () => Promise<{ ok: true } | { ok: false; error: string }>, extra: { onOfrecerPausa?: () => void; onOpenChange?: (o: boolean) => void } = {}) =>
    render(
      <DarDeBajaDialog
        open
        onOpenChange={extra.onOpenChange ?? vi.fn()}
        nombre="Ana"
        onConfirmar={onConfirmar as never}
        onOfrecerPausa={extra.onOfrecerPausa ?? vi.fn()}
        detalleOferta="Ana entrena desde mayo 2026."
        hechos={HECHOS}
      />,
    );

  it("antes de la baja ofrece una pausa: rótulo, título, detalle y datos clave", () => {
    const r = oferta(vi.fn());
    expect(r.getByTestId("dar-baja-eyebrow").textContent).toBe("Antes de dar de baja");
    expect(r.getByTestId("dar-baja-dialog").textContent).toContain("¿Querés ofrecerle una pausa?");
    expect(r.getByTestId("dar-baja-dialog").textContent).toContain("Ana entrena desde mayo 2026.");
    const hechos = r.getByTestId("dar-baja-hechos");
    expect(hechos.textContent).toContain("Cuota");
    expect(hechos.textContent).toContain("$45.000");
    expect(hechos.textContent).toContain("Sesiones");
    expect(r.getByTestId("dar-baja-ofrecer-pausa").textContent).toContain("Ofrecer pausa");
    expect(r.getByTestId("dar-baja-confirmar").textContent).toBe("Dar de baja");
  });

  it("«Ofrecer pausa» cierra la ventana y abre la conversación, sin registrar la baja", async () => {
    const onConfirmar = vi.fn();
    const onOfrecerPausa = vi.fn();
    const onOpenChange = vi.fn();
    const r = oferta(onConfirmar, { onOfrecerPausa, onOpenChange });
    await fireEvent.click(r.getByTestId("dar-baja-ofrecer-pausa"));
    expect(onOfrecerPausa).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirmar).not.toHaveBeenCalled();
  });

  it("al registrar: «Registrando baja…» y botones deshabilitados (sin doble envío)", async () => {
    const onConfirmar = vi.fn(() => new Promise<{ ok: true }>(() => {}));
    const r = oferta(onConfirmar);
    await fireEvent.click(r.getByTestId("dar-baja-confirmar"));
    expect(r.getByTestId("dar-baja-confirmar").textContent).toContain("Registrando baja…");
    expect(r.getByTestId("dar-baja-confirmar").hasAttribute("disabled")).toBe(true);
    await fireEvent.click(r.getByTestId("dar-baja-confirmar"));
    expect(onConfirmar).toHaveBeenCalledTimes(1);
  });

  it("error: «No pudimos registrar la baja» con Reintentar que vuelve a intentar", async () => {
    const onConfirmar = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "red" })
      .mockResolvedValueOnce({ ok: true });
    const onOpenChange = vi.fn();
    const r = oferta(onConfirmar, { onOpenChange });
    await fireEvent.click(r.getByTestId("dar-baja-confirmar"));
    const error = r.getByTestId("dar-baja-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("No pudimos registrar la baja");
    expect(error.textContent).toContain("Reintentá. Ana sigue activo.");
    await fireEvent.click(r.getByTestId("dar-baja-reintentar"));
    expect(onConfirmar).toHaveBeenCalledTimes(2);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("sin conexión: aviso con ícono y la baja no se registró", async () => {
    const r = oferta(vi.fn().mockResolvedValue({ ok: false, error: "offline" }));
    await fireEvent.click(r.getByTestId("dar-baja-confirmar"));
    const aviso = r.getByTestId("dar-baja-sin-conexion");
    expect(aviso.textContent).toContain("La baja no se registró.");
    expect(aviso.querySelector("svg")).toBeTruthy();
    expect(r.queryByTestId("dar-baja-error")).toBeNull();
  });
});

describe("GOZS-1850 · 18 enlace de acceso", () => {
  const URL_ENLACE = "https://gozster.app/unirse/abc123";

  it("muestra el enlace y cuándo caduca; copiar confirma «Enlace copiado»", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const r = render(
      <EnlaceAcceso url={URL_ENLACE} rotulo="Enlace" caducaEl="2027-01-07T15:00:00Z" ahora={new Date("2026-12-31T12:00:00Z")} />,
    );
    expect((r.getByTestId("enlace-acceso") as HTMLInputElement).value).toBe(URL_ENLACE);
    expect(r.getByTestId("enlace-acceso-caduca").textContent).toMatch(/^Caduca el .+\.$/);
    await fireEvent.click(r.getByTestId("enlace-acceso-copiar"));
    expect(writeText).toHaveBeenCalledWith(URL_ENLACE);
    expect(r.getByTestId("enlace-acceso-copiado").textContent).toContain("Enlace copiado");
    expect(r.getByTestId("enlace-acceso-copiar").textContent).toContain("Copiado");
  });

  it("si el portapapeles falla: «No pudimos copiar» y pide seleccionar el texto", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denegado")) } });
    const r = render(<EnlaceAcceso url={URL_ENLACE} rotulo="Enlace" ayuda="Sirve una sola vez." />);
    expect(r.container.textContent).toContain("Sirve una sola vez.");
    // El DOM de prueba no trae `select()`: el espía confirma que el texto queda seleccionado para copiarlo a mano.
    // Cada evento rearma el árbol, así que el espía va en el prototipo del elemento (y se quita al final).
    const proto = Object.getPrototypeOf(r.getByTestId("enlace-acceso")) as { select?: () => void };
    const select = vi.fn();
    proto.select = select;
    try {
      await fireEvent.click(r.getByTestId("enlace-acceso-copiar"));
    } finally {
      delete proto.select;
    }
    expect(select).toHaveBeenCalled();
    const error = r.getByTestId("enlace-acceso-error-copia");
    expect(error.textContent).toContain("No pudimos copiar");
    expect(error.textContent).toContain("Seleccioná el texto.");
    expect(r.queryByTestId("enlace-acceso-copiado")).toBeNull();
  });

  it("caducado: aviso con «Renovar» y copiar deshabilitado", async () => {
    const onRenovar = vi.fn();
    const r = render(
      <EnlaceAcceso
        url={URL_ENLACE}
        rotulo="Enlace"
        caducaEl="2026-12-01T12:00:00Z"
        ahora={new Date("2026-12-31T12:00:00Z")}
        onRenovar={onRenovar}
      />,
    );
    expect(r.getByTestId("enlace-acceso-caducado").textContent).toContain("Caducó el");
    expect(r.getByTestId("enlace-acceso-copiar").hasAttribute("disabled")).toBe(true);
    expect(r.queryByTestId("enlace-acceso-caduca")).toBeNull();
    await fireEvent.click(r.getByTestId("enlace-acceso-renovar-caducado"));
    expect(onRenovar).toHaveBeenCalledTimes(1);
  });

  it("sin conexión: aviso con ícono y no deja renovar", () => {
    const r = render(<EnlaceAcceso url={URL_ENLACE} rotulo="Enlace" onRenovar={vi.fn()} onEnviarCorreo={vi.fn()} sinConexion />);
    const aviso = r.getByTestId("enlace-acceso-sin-conexion");
    expect(aviso.textContent).toContain("No podés renovar sin conexión.");
    expect(aviso.querySelector("svg")).toBeTruthy();
    expect(r.getByTestId("enlace-acceso-renovar").hasAttribute("disabled")).toBe(true);
  });

  it("la invitación de Equipo usa el enlace v10 conservando sus testid", async () => {
    const onInvitar = vi.fn().mockResolvedValue({ ok: true, data: { enlace: URL_ENLACE, emailEnviado: false } });
    const r = render(<FormularioInvitar onInvitar={onInvitar} onListo={vi.fn()} onCancelar={vi.fn()} />);
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "ana@ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    expect(r.getByTestId("invitar-enlace-panel")).toBeTruthy();
    expect((r.getByTestId("invitar-enlace") as HTMLInputElement).value).toBe(URL_ENLACE);
    expect(r.getByTestId("invitar-copiar-enlace")).toBeTruthy();
    expect(r.container.textContent).toContain("Sirve una sola vez y vence en 7 días.");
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
