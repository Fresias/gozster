// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FormularioInvitar } from "@/components/coach/organizacion/invitar-miembro";
import { traducirError, type ErrorOrg, type ResultadoOrg } from "@/services/organizacion-service";

/**
 * Invitar al equipo · «Enviar invitación» es un botón con estado (`StudioBotonEstado`, K1).
 *
 * Lo que ya hacía no cambia: mismo `data-testid`, deshabilitado al guardar (un solo envío), el motivo del error
 * bajo el campo y deshabilitado sin conexión. Lo nuevo: si el envío no llegó (`codigo: "red"`), el botón pasa a
 * error y un clic reintenta lo mismo; un rechazo del servicio no se arregla reintentando y lo deja como estaba.
 */
const nada = () => {};

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;

function montar(nodo: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(nodo));
  return caja;
}
const boton = (testid: string) => caja!.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`)!;
const regiones = () => [...caja!.querySelectorAll('[role="status"]')];
const clic = (el: Element) => act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
/** Deja correr las promesas ya resueltas (sin temporizadores). */
const asentar = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  vi.unstubAllGlobals();
});

describe("Invitar al equipo · «Enviar invitación» con el botón con estado", () => {
  const fallo = (error: ErrorOrg): ResultadoOrg<unknown> => ({ ok: false, error });
  const DE_RED: ErrorOrg = { codigo: "red", mensaje: "Sin respuesta del servicio." };
  const RECHAZO: ErrorOrg = { codigo: "otra_organizacion", mensaje: "Esa persona ya pertenece a otra organización." };
  const enviar = () => boton("invitar-enviar");
  const escribir = (valor: string) => {
    const campo = caja!.querySelector<HTMLInputElement>('[data-testid="invitar-email"]')!;
    const fijar = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      fijar.call(campo, valor);
      campo.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  it("en reposo conserva su `data-testid`, su nombre y su rótulo", () => {
    montar(<FormularioInvitar onInvitar={vi.fn()} onListo={nada} onCancelar={nada} />);
    expect(enviar().getAttribute("data-estado")).toBe("reposo");
    expect(enviar().getAttribute("aria-label")).toBe("Enviar invitación");
    expect(enviar().textContent).toBe("Enviar invitación");
    expect(enviar().disabled).toBe(false);
    expect(regiones()).toHaveLength(1);
    expect(regiones()[0]!.textContent).toBe("");
  });

  it("guardando: «Enviando…», ocupado y deshabilitado; un segundo clic no manda otra invitación", async () => {
    let resolver: (r: ResultadoOrg<unknown>) => void = nada;
    const onInvitar = vi.fn(() => new Promise<ResultadoOrg<unknown>>((r) => { resolver = r; }));
    const onListo = vi.fn();
    montar(<FormularioInvitar onInvitar={onInvitar} onListo={onListo} onCancelar={nada} />);
    escribir("nora@ficticio.ar");
    clic(enviar());
    expect(enviar().textContent).toBe("Enviando…");
    expect(enviar().getAttribute("aria-busy")).toBe("true");
    expect(enviar().disabled).toBe(true);
    expect(regiones()[0]!.textContent).toBe("Enviando la invitación…");
    clic(enviar());
    expect(onInvitar).toHaveBeenCalledTimes(1);
    resolver({ ok: true, data: { emailEnviado: true, enlace: null } });
    await asentar();
    expect(onListo).toHaveBeenCalledWith("nora@ficticio.ar", true);
  });

  it("si el envío no llegó: el motivo se sigue leyendo bajo el campo, el botón ofrece «Reintentar» y un clic reintenta", async () => {
    const respuestas: ResultadoOrg<unknown>[] = [fallo(DE_RED), { ok: true, data: { emailEnviado: true, enlace: null } }];
    const onInvitar = vi.fn(() => Promise.resolve(respuestas.shift()!));
    const onListo = vi.fn();
    montar(<FormularioInvitar onInvitar={onInvitar} onListo={onListo} onCancelar={nada} />);
    escribir("nora@ficticio.ar");
    clic(enviar());
    await asentar();
    expect(caja!.querySelector(".s-field__error")!.textContent).toBe("Sin respuesta del servicio.");
    expect(enviar().getAttribute("data-estado")).toBe("error");
    expect(enviar().getAttribute("data-error")).toBe("true");
    expect(enviar().textContent).toBe("Reintentar");
    // El nombre accesible empieza por lo que se lee en el botón (WCAG 2.5.3) y sigue diciendo qué se reintenta.
    expect(enviar().getAttribute("aria-label")).toBe("Reintentar: Enviar invitación");
    expect(enviar().disabled).toBe(false);
    expect(regiones()[0]!.textContent).toBe("No pudimos enviar la invitación. Revisá la conexión y probá de nuevo.");

    clic(enviar());
    await asentar();
    expect(onInvitar).toHaveBeenCalledTimes(2);
    expect(onInvitar).toHaveBeenLastCalledWith({ email: "nora@ficticio.ar", rol: "COACH", tambienEntrena: false });
    expect(onListo).toHaveBeenCalledWith("nora@ficticio.ar", true);
  });

  it("el motivo real de un envío que no llegó se lee con la voz de siempre («No pudimos…»), igual que el anuncio", async () => {
    // El motivo bajo el campo lo escribe el servicio (`organizacion-service`), fuera del contrato de texto de Studio:
    // acá se usa el error verdadero de una falla sin código (red caída, 500 del servicio), no uno inventado.
    const deRed = traducirError({ message: "Failed to fetch" });
    expect(deRed.codigo).toBe("red");
    montar(<FormularioInvitar onInvitar={() => Promise.resolve(fallo(deRed))} onListo={nada} onCancelar={nada} />);
    escribir("nora@ficticio.ar");
    clic(enviar());
    await asentar();
    expect(enviar().getAttribute("data-estado")).toBe("error");
    const motivo = caja!.querySelector(".s-field__error")!.textContent ?? "";
    expect(motivo).toMatch(/^No pudimos /);
    expect(motivo).not.toMatch(/[Nn]o se pud/);
    expect(regiones()[0]!.textContent).toMatch(/^No pudimos /);
  });

  it("si cambia lo que se manda, ya no es un reintento: el botón vuelve a «Enviar invitación»", async () => {
    montar(<FormularioInvitar onInvitar={() => Promise.resolve(fallo(DE_RED))} onListo={nada} onCancelar={nada} />);
    escribir("nora@ficticio.ar");
    clic(enviar());
    await asentar();
    expect(enviar().getAttribute("data-estado")).toBe("error");
    escribir("nora.coach@ficticio.ar");
    expect(enviar().getAttribute("data-estado")).toBe("reposo");
    expect(enviar().textContent).toBe("Enviar invitación");
    expect(enviar().getAttribute("aria-label")).toBe("Enviar invitación");
    // El motivo del intento anterior sigue a la vista hasta el próximo envío, como antes.
    expect(caja!.querySelector(".s-field__error")!.textContent).toBe("Sin respuesta del servicio.");
    escribir("nora@ficticio.ar");
    expect(enviar().getAttribute("data-estado")).toBe("error");
  });

  it("un rechazo (no se arregla reintentando) deja el botón como estaba, con el motivo bajo el campo", async () => {
    const onInvitar = vi.fn(() => Promise.resolve(fallo(RECHAZO)));
    montar(<FormularioInvitar onInvitar={onInvitar} onListo={nada} onCancelar={nada} />);
    clic(enviar()); // mail vacío: no llama y pide el mail, sin ofrecer reintento
    await asentar();
    expect(onInvitar).not.toHaveBeenCalled();
    expect(caja!.textContent).toContain("Ingresá el mail de la persona.");
    expect(enviar().getAttribute("data-estado")).toBe("reposo");
    escribir("nora@ficticio.ar");
    clic(enviar());
    await asentar();
    expect(caja!.querySelector(".s-field__error")!.textContent).toBe(RECHAZO.mensaje);
    expect(enviar().getAttribute("data-estado")).toBe("reposo");
    expect(enviar().textContent).toBe("Enviar invitación");
    expect(enviar().hasAttribute("data-error")).toBe(false);
    expect(regiones()[0]!.textContent).toBe("");
  });

  it("sin conexión sigue deshabilitado y no manda nada", () => {
    const onInvitar = vi.fn();
    montar(<FormularioInvitar onInvitar={onInvitar} onListo={nada} onCancelar={nada} sinConexion />);
    expect(enviar().disabled).toBe(true);
    clic(enviar());
    expect(onInvitar).not.toHaveBeenCalled();
    expect(caja!.querySelector('[data-testid="invitar-sin-conexion"]')).not.toBeNull();
  });
});
