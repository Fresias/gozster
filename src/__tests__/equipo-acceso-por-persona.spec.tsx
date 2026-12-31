// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/equipo",
}));

import { AccesoMiembro, type AccesoMiembroProps } from "@/components/coach/organizacion/acceso-miembro";
import { EquipoVista, type EquipoVistaProps } from "@/components/coach/organizacion/equipo-studio";
import type { AccionesMiembro } from "@/components/coach/organizacion/opciones-miembro";
import { MOTIVO_MAYORIA, MOTIVO_PISO, MOTIVO_PROPIO, MOTIVO_SOLO_COACH } from "@/lib/acceso-equipo";
import { permisosStudio } from "@/lib/permisos-org";
import type { ErrorOrg, MiembroEquipo, PedidoBajaHeadCoach, ResultadoOrg } from "@/services/organizacion-service";

/**
 * Equipo · acceso por persona (K40). Cada persona lleva una pastilla con su nivel que abre un panel con los
 * tres niveles (grupo de radios), la frase que dice qué ve y la tira. Marcar un nivel no guarda: finanzas
 * pregunta hasta cuándo, quitar finanzas pide un botón y cambiar de rol pide confirmar. Lo que quien mira
 * no puede dar queda a la vista, bloqueado, con el motivo que devolvería la base.
 */

const HEAD_A: MiembroEquipo = { perfilId: "hc-a", nombre: "Gonzalo S.", email: "g@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: true, alumnos: 30, alumnosAsignados: 30, alumnosVisibles: 52 };
const HEAD_B: MiembroEquipo = { perfilId: "hc-b", nombre: "Marcos R.", email: "m@ficticio.ar", rol: "HEAD_COACH", veFinanzas: false, tambienEntrena: false, alumnos: 0, alumnosAsignados: 0, alumnosVisibles: 52 };
const COACH_N: MiembroEquipo = { perfilId: "co-n", nombre: "Nico G.", email: "n@ficticio.ar", rol: "COACH", veFinanzas: false, tambienEntrena: false, alumnos: 12, alumnosAsignados: 14, alumnosVisibles: 14 };
const COACH_FIN: MiembroEquipo = { ...COACH_N, veFinanzas: true, veFinanzasHasta: "2027-01-12" };

const HC = permisosStudio({ esSuperadmin: false, rol: "HEAD_COACH", veFinanzas: false });
const SA = permisosStudio({ esSuperadmin: true, rol: null, veFinanzas: false });
const COACH = permisosStudio({ esSuperadmin: false, rol: "COACH", veFinanzas: false });

/** 29 dic 2026, mediodía en Buenos Aires: 30 días después es el 28 ene 2027. */
const AHORA = Date.parse("2026-12-29T15:00:00Z");

const ok = <T,>(data: T): Promise<ResultadoOrg<T>> => Promise.resolve({ ok: true, data });
const fallo = (mensaje: string): Promise<ResultadoOrg<unknown>> =>
  Promise.resolve({ ok: false, error: { codigo: "invalido", mensaje } satisfies ErrorOrg });

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;
let esCelular = false;

function montar(nodo: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(nodo));
  return caja;
}
const q = <T extends HTMLElement = HTMLElement>(testid: string) => caja!.querySelector<T>(`[data-testid="${testid}"]`);
const pedir = <T extends HTMLElement = HTMLElement>(testid: string): T => {
  const el = q<T>(testid);
  if (!el) throw new Error(`No está [data-testid="${testid}"]`);
  return el;
};
const clic = (el: Element) => act(() => { el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })); });
/** Deja correr las promesas ya resueltas (sin temporizadores). */
const asentar = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
const radio = (nivel: "coach" | "finanzas" | "head") => pedir<HTMLInputElement>(`acceso-nivel-${nivel}`);

function props(extra: Partial<AccesoMiembroProps> = {}): AccesoMiembroProps {
  return {
    miembro: COACH_N,
    totalAlumnos: 52,
    orgNombre: "GOZS",
    headCoaches: 2,
    pedido: null,
    permisos: HC,
    yoId: "hc-a",
    sinConexion: false,
    ahora: AHORA,
    acciones: { fijarFinanzas: vi.fn(() => ok(null)), cambiarRol: vi.fn(() => ok(null)) },
    onBaja: vi.fn(),
    ...extra,
  };
}
const abrir = (p: AccesoMiembroProps) => {
  montar(<AccesoMiembro {...p} />);
  clic(pedir(`acceso-${p.miembro.perfilId}`));
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  esCelular = false;
  // «Reducir movimiento»: la salida del panel no espera una animación. El ancho lo decide cada caso.
  vi.stubGlobal("matchMedia", (media: string) => ({
    media,
    matches: media.includes("prefers-reduced-motion") ? true : media.includes("max-width: 767px") ? esCelular : false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  vi.unstubAllGlobals();
});

describe("Equipo · pastilla de acceso", () => {
  it("dice el nivel con ícono y texto, y el lector oye también hasta cuándo", () => {
    montar(<AccesoMiembro {...props({ miembro: COACH_FIN })} />);
    const pastilla = pedir("acceso-co-n");
    expect(pastilla.tagName).toBe("BUTTON");
    expect(pastilla.textContent).toBe("Ve finanzas· hasta el 12 ene 2027");
    expect(pastilla.getAttribute("aria-label")).toBe("Acceso de Nico G.: Ve finanzas hasta el 12 ene 2027");
    expect(pastilla.getAttribute("data-nivel")).toBe("finanzas");
    expect(pastilla.getAttribute("aria-haspopup")).toBe("dialog");
    expect(pastilla.getAttribute("aria-expanded")).toBe("false");
    expect(pastilla.querySelectorAll("svg[aria-hidden='true']")).toHaveLength(2); // nivel y flecha
  });

  it.each([
    [COACH_N, "coach", "Sin finanzas", "Acceso de Nico G.: Sin finanzas"],
    [{ ...COACH_N, veFinanzas: true, veFinanzasHasta: null }, "finanzas", "Ve finanzas", "Acceso de Nico G.: Ve finanzas"],
    [HEAD_B, "head", "Head coach", "Acceso de Marcos R.: Head coach"],
  ] as const)("nivel %#: rótulo y nombre accesible", (miembro, nivel, texto, nombre) => {
    montar(<AccesoMiembro {...props({ miembro })} />);
    const pastilla = pedir(`acceso-${miembro.perfilId}`);
    expect(pastilla.getAttribute("data-nivel")).toBe(nivel);
    expect(pastilla.textContent).toBe(texto);
    expect(pastilla.getAttribute("aria-label")).toBe(nombre);
  });

  it("quien no gestiona el equipo ve el nivel escrito, sin nada para apretar", () => {
    montar(<AccesoMiembro {...props({ miembro: COACH_FIN, permisos: COACH })} />);
    expect(pedir("acceso-co-n").tagName).not.toBe("BUTTON");
    expect(pedir("acceso-co-n").textContent).toBe("Ve finanzas hasta el 12 ene 2027");
    expect(caja!.querySelector("button")).toBeNull();
  });
});

describe("Equipo · panel de acceso: niveles, frase y tira", () => {
  it("abre un diálogo con un grupo de radios (no un menú): tres niveles, el actual marcado y con el foco", () => {
    abrir(props());
    expect(pedir("acceso-co-n").getAttribute("aria-expanded")).toBe("true");
    const dialogo = caja!.querySelector('[role="dialog"]')!;
    expect(dialogo.getAttribute("aria-label")).toBe("Acceso de Nico G.");
    expect(dialogo.classList.contains("s-acceso__panel")).toBe(true);
    expect(caja!.querySelector('[role="menu"], [role^="menuitem"]')).toBeNull();
    const grupo = dialogo.querySelector('[role="radiogroup"]')!;
    expect(grupo.getAttribute("aria-label")).toBe("Nivel de acceso");
    const radios = [...grupo.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((r) => r.value)).toEqual(["coach", "finanzas", "head"]);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(radios.map((r) => r.checked)).toEqual([true, false, false]);
    expect(document.activeElement).toBe(radio("coach"));
    // Cada nivel dice qué alcanza y a cuántos: el estado no depende del color.
    expect(radio("coach").closest("label")!.textContent).toBe("Coach14 alumnosSus alumnos asignados, sin montos");
    expect(radio("finanzas").closest("label")!.textContent).toBe("Coach con finanzas14 con cuotaSus alumnos y sus cuotas, solo lectura");
    expect(radio("head").closest("label")!.textContent).toBe("Head coach52 alumnosSocio: gestiona el equipo y todas las finanzas");
  });

  it("la frase dice qué ve la persona y se anuncia una sola vez: la tira no tiene rótulo", () => {
    abrir(props());
    const frase = pedir("acceso-frase");
    expect(frase.textContent).toBe("Nico ve 14 de los 52 alumnos de GOZS. Los montos se le muestran como ***.");
    expect(frase.getAttribute("aria-live")).toBe("polite");
    expect(caja!.querySelector('[role="dialog"]')!.getAttribute("aria-describedby")).toBe(frase.id);
    const tira = pedir("acceso-tira");
    expect(tira.getAttribute("aria-hidden")).toBe("true");
    expect(tira.hasAttribute("aria-label")).toBe(false);
    expect(caja!.querySelector('[role="img"]')).toBeNull();
    // Una marca por alumno: 14 que ve (sin montos) y 38 que no.
    expect(tira.getAttribute("data-modo")).toBe("marcas");
    expect(tira.querySelectorAll('.s-acceso__marca[data-ve="alumno"]')).toHaveLength(14);
    expect(tira.querySelectorAll('.s-acceso__marca[data-ve="no"]')).toHaveLength(38);
  });

  it("al marcar otro nivel, la frase y la tira muestran lo que vería con ese nivel", () => {
    abrir(props());
    clic(radio("finanzas"));
    expect(pedir("acceso-frase").textContent).toBe("Nico ve 14 de los 52 alumnos de GOZS. Sus cuotas, en solo lectura.");
    expect(pedir("acceso-tira").querySelectorAll('.s-acceso__marca[data-ve="cuota"]')).toHaveLength(14);
  });

  it("con más de 60 alumnos la tira pasa a una barra de dos tramos con las mismas cifras", () => {
    abrir(props({ totalAlumnos: 200 }));
    const tira = pedir("acceso-tira");
    expect(tira.getAttribute("data-modo")).toBe("barra");
    const tramos = [...tira.querySelectorAll<HTMLElement>(".s-acceso__marca")];
    expect(tramos.map((t) => [t.getAttribute("data-ve"), t.style.getPropertyValue("--s-acceso-peso")])).toEqual([
      ["alumno", "14"],
      ["no", "186"],
    ]);
    expect(pedir("acceso-frase").textContent).toContain("Nico ve 14 de los 200 alumnos de GOZS.");
  });

  it("sin el total (base anterior) no dibuja la tira y la frase no inventa cifras", () => {
    abrir(props({ totalAlumnos: null, miembro: { ...COACH_N, alumnosAsignados: undefined, alumnosVisibles: undefined } }));
    expect(q("acceso-tira")).toBeNull();
    expect(pedir("acceso-frase").textContent).toBe("Nico ve 12 alumnos de GOZS. Los montos se le muestran como ***.");
  });
});

describe("Equipo · «Coach con finanzas» pregunta hasta cuándo", () => {
  it("marcar el nivel no guarda: ofrece la lista cerrada y «Sin fecha de fin»", () => {
    const p = props();
    abrir(p);
    clic(radio("finanzas"));
    expect(radio("finanzas").checked).toBe(true);
    expect(pedir("acceso-pregunta-fin").textContent).toContain("¿Hasta cuándo ve finanzas?");
    expect(pedir("acceso-fin-30").textContent).toBe("Por 30 días, hasta el 28 ene 2027");
    expect(pedir("acceso-fin-sin-fecha").textContent).toBe("Sin fecha de fin");
    expect(p.acciones.fijarFinanzas).not.toHaveBeenCalled();
    // Cancelar deja todo como estaba.
    clic(pedir("acceso-cancelar"));
    expect(radio("coach").checked).toBe(true);
    expect(q("acceso-pregunta-fin")).toBeNull();
    expect(p.acciones.fijarFinanzas).not.toHaveBeenCalled();
  });

  it("guardando: verbo en curso, un solo envío, y al terminar cierra y devuelve el foco a la pastilla", async () => {
    let resolver: (r: ResultadoOrg<unknown>) => void = () => {};
    const fijarFinanzas = vi.fn(() => new Promise<ResultadoOrg<unknown>>((r) => { resolver = r; }));
    abrir(props({ acciones: { fijarFinanzas, cambiarRol: vi.fn() } }));
    clic(radio("finanzas"));
    clic(pedir("acceso-fin-30"));
    expect(fijarFinanzas).toHaveBeenCalledWith("co-n", true, 30);
    const boton = pedir<HTMLButtonElement>("acceso-fin-30");
    expect(boton.textContent).toBe("Guardando…");
    expect(boton.getAttribute("aria-busy")).toBe("true");
    expect(boton.disabled).toBe(true);
    expect(pedir<HTMLButtonElement>("acceso-fin-sin-fecha").disabled).toBe(true);
    expect(pedir<HTMLButtonElement>("acceso-cancelar").disabled).toBe(true);
    // Ni otro clic ni cerrar mientras guarda.
    clic(boton);
    clic(pedir("acceso-fin-sin-fecha"));
    clic(pedir("acceso-co-n"));
    expect(fijarFinanzas).toHaveBeenCalledTimes(1);
    expect(q("acceso-panel-co-n")).not.toBeNull();

    resolver({ ok: true, data: null });
    await asentar();
    expect(q("acceso-panel-co-n")).toBeNull();
    expect(pedir("acceso-co-n").getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(pedir("acceso-co-n"));
  });

  it("«Sin fecha de fin» habilita sin días", async () => {
    const p = props();
    abrir(p);
    clic(radio("finanzas"));
    clic(pedir("acceso-fin-sin-fecha"));
    await asentar();
    expect(p.acciones.fijarFinanzas).toHaveBeenCalledWith("co-n", true, null);
  });

  it("si la base rechaza, el nivel vuelve atrás y el error se lee adentro del panel", async () => {
    const fijarFinanzas = vi.fn(() => fallo("Elegí una de las opciones de vencimiento"));
    abrir(props({ acciones: { fijarFinanzas, cambiarRol: vi.fn() } }));
    clic(radio("finanzas"));
    clic(pedir("acceso-fin-30"));
    await asentar();
    expect(q("acceso-panel-co-n")).not.toBeNull();
    expect(radio("coach").checked).toBe(true);
    expect(radio("finanzas").checked).toBe(false);
    expect(q("acceso-pregunta-fin")).toBeNull();
    const error = pedir("miembro-ve-finanzas-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toBe("Elegí una de las opciones de vencimiento");
    // Volver a elegir limpia el error.
    clic(radio("finanzas"));
    expect(q("miembro-ve-finanzas-error")).toBeNull();
  });

  it("quien ya ve finanzas: dice hasta cuándo y deja cambiar la fecha con la misma pregunta", async () => {
    const p = props({ miembro: COACH_FIN });
    abrir(p);
    expect(radio("finanzas").checked).toBe(true);
    expect(pedir("acceso-fin-actual").textContent).toContain("Ve finanzas hasta el 12 ene 2027.");
    expect(q("acceso-pregunta-fin")).toBeNull();
    clic(pedir("acceso-cambiar-fecha"));
    clic(pedir("acceso-fin-sin-fecha"));
    await asentar();
    expect(p.acciones.fijarFinanzas).toHaveBeenCalledWith("co-n", true, null);
  });

  it("quitar finanzas pide un botón (las flechas del grupo no guardan solas)", async () => {
    const p = props({ miembro: COACH_FIN });
    abrir(p);
    clic(radio("coach"));
    expect(p.acciones.fijarFinanzas).not.toHaveBeenCalled();
    expect(pedir("acceso-pregunta-quitar").textContent).toContain("¿Quitarle las finanzas a Nico?");
    clic(pedir("acceso-quitar-finanzas"));
    await asentar();
    expect(p.acciones.fijarFinanzas).toHaveBeenCalledTimes(1);
    expect((p.acciones.fijarFinanzas as ReturnType<typeof vi.fn>).mock.calls[0]!.slice(0, 2)).toEqual(["co-n", false]);
    expect(q("acceso-panel-co-n")).toBeNull();
  });
});

describe("Equipo · «Head coach» pide confirmar", () => {
  it("abre la confirmación de Studio y avisa que volver atrás necesita la mayoría; recién ahí cambia el rol", async () => {
    const p = props();
    abrir(p);
    clic(radio("head"));
    const confirmacion = pedir("confirmar-cambiar-rol");
    expect(confirmacion.closest('[role="alertdialog"]')).not.toBeNull();
    expect(confirmacion.textContent).toContain("¿Cambiar el rol de Nico G.?");
    expect(confirmacion.textContent).toContain("Para volver atrás hace falta la mayoría de los head coaches.");
    expect(p.acciones.cambiarRol).not.toHaveBeenCalled();
    clic(pedir("confirmar-cambiar-rol-confirmar"));
    await asentar();
    expect(p.acciones.cambiarRol).toHaveBeenCalledWith("co-n", "HEAD_COACH");
    expect(q("acceso-panel-co-n")).toBeNull();
  });

  it("cancelar la confirmación deja el nivel que tenía", () => {
    const p = props();
    abrir(p);
    clic(radio("head"));
    clic(pedir("confirmar-cambiar-rol-cancelar"));
    expect(q("confirmar-cambiar-rol")).toBeNull();
    expect(radio("coach").checked).toBe(true);
    expect(p.acciones.cambiarRol).not.toHaveBeenCalled();
  });

  it("guardando muestra «Cambiando…» sin doble envío; si la base rechaza, el error queda en la confirmación y el radio vuelve", async () => {
    let resolver: (r: ResultadoOrg<unknown>) => void = () => {};
    const cambiarRol = vi.fn(() => new Promise<ResultadoOrg<unknown>>((r) => { resolver = r; }));
    abrir(props({ acciones: { fijarFinanzas: vi.fn(), cambiarRol } }));
    clic(radio("head"));
    clic(pedir("confirmar-cambiar-rol-confirmar"));
    const confirmar = pedir<HTMLButtonElement>("confirmar-cambiar-rol-confirmar");
    expect(confirmar.textContent).toBe("Cambiando…");
    expect(confirmar.disabled).toBe(true);
    clic(confirmar);
    expect(cambiarRol).toHaveBeenCalledTimes(1);

    resolver({ ok: false, error: { codigo: "sin_permiso", mensaje: "No tenés permiso para esta acción." } });
    await asentar();
    expect(pedir("confirmar-cambiar-rol").textContent).toContain("No tenés permiso para esta acción.");
    expect(radio("coach").checked).toBe(true);
    expect(pedir<HTMLButtonElement>("confirmar-cambiar-rol-confirmar").disabled).toBe(false);
  });
});

describe("Equipo · nivel bloqueado: a la vista, con foco y con su motivo", () => {
  it("a otro head coach no se le saca el rol sin la mayoría: los dos niveles reciben foco y explican quién decide", () => {
    const p = props({ miembro: HEAD_B });
    abrir(p);
    expect(radio("head").checked).toBe(true);
    const motivo = pedir("acceso-motivo");
    expect(motivo.textContent).toContain(`${MOTIVO_MAYORIA}.`);
    for (const nivel of ["coach", "finanzas"] as const) {
      const r = radio(nivel);
      // Bloqueado pero no `disabled`: entra en el recorrido del teclado y el lector lee el motivo.
      expect(r.disabled).toBe(false);
      expect(r.getAttribute("aria-disabled")).toBe("true");
      expect(r.getAttribute("aria-describedby")).toBe(motivo.id);
      act(() => r.focus());
      expect(document.activeElement).toBe(r);
      clic(r);
      expect(r.checked).toBe(false);
      expect(radio("head").checked).toBe(true);
    }
    expect(radio("head").hasAttribute("aria-disabled")).toBe(false);
    expect(q("confirmar-cambiar-rol")).toBeNull();
    expect(p.acciones.cambiarRol).not.toHaveBeenCalled();
    expect(p.acciones.fijarFinanzas).not.toHaveBeenCalled();
  });

  it("«Pedir baja» lleva al flujo de baja y cierra el panel; con un pedido en curso, lleva a verlo", () => {
    const p = props({ miembro: HEAD_B });
    abrir(p);
    expect(pedir("acceso-pedir-baja").textContent).toBe("Pedir baja");
    clic(pedir("acceso-pedir-baja"));
    expect(p.onBaja).toHaveBeenCalledTimes(1);
    expect(q("acceso-panel-hc-b")).toBeNull();

    act(() => raiz!.unmount());
    caja!.remove();
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "PENDIENTE", votos: [], necesarias: 2, venceEl: "2027-01-02T12:00:00Z" };
    abrir(props({ miembro: HEAD_B, pedido }));
    expect(pedir("acceso-pedir-baja").textContent).toBe("Ver el pedido de baja");
  });

  it("la propia fila: nadie cambia su propio acceso, y no se ofrece pedir la propia baja", () => {
    abrir(props({ miembro: HEAD_A }));
    expect(pedir("acceso-motivo").textContent).toContain(`${MOTIVO_PROPIO}.`);
    expect(radio("coach").getAttribute("aria-disabled")).toBe("true");
    expect(radio("finanzas").getAttribute("aria-disabled")).toBe("true");
    expect(q("acceso-pedir-baja")).toBeNull();
  });

  it("a un coach no se le bloquea nada: no hay motivo", () => {
    abrir(props());
    expect(q("acceso-motivo")).toBeNull();
    expect(caja!.querySelector('input[aria-disabled="true"]')).toBeNull();
  });

  it("sin conexión el panel se lee, pero ningún nivel se puede cambiar", () => {
    const p = props({ sinConexion: true, miembro: COACH_FIN });
    abrir(p);
    expect(pedir("acceso-motivo").textContent).toContain("Sin conexión: los cambios del equipo se hacen con señal.");
    clic(radio("coach"));
    clic(radio("head"));
    expect(radio("finanzas").checked).toBe(true);
    expect(q("acceso-cambiar-fecha")).toBeNull();
    expect(p.acciones.fijarFinanzas).not.toHaveBeenCalled();
  });
});

describe("Equipo · superadmin: degrada sin votación", () => {
  it("pasar un head coach a «Coach» no está bloqueado y se confirma; finanzas recién después, ya como coach", async () => {
    const p = props({ miembro: HEAD_B, permisos: SA, yoId: "sa" });
    abrir(p);
    expect(radio("coach").hasAttribute("aria-disabled")).toBe(false);
    expect(radio("finanzas").getAttribute("aria-disabled")).toBe("true");
    expect(pedir("acceso-motivo").textContent).toContain(`${MOTIVO_SOLO_COACH}.`);
    expect(q("acceso-pedir-baja")).toBeNull();
    clic(radio("coach"));
    expect(pedir("confirmar-cambiar-rol").textContent).toContain("Pasa a ver solo sus alumnos asignados.");
    expect(pedir("confirmar-cambiar-rol").textContent).not.toContain("mayoría");
    clic(pedir("confirmar-cambiar-rol-confirmar"));
    await asentar();
    expect(p.acciones.cambiarRol).toHaveBeenCalledWith("hc-b", "COACH");
  });

  it("al único head coach no lo degrada ni el superadmin: la organización necesita uno", () => {
    const p = props({ miembro: HEAD_B, permisos: SA, yoId: "sa", headCoaches: 1 });
    abrir(p);
    expect(pedir("acceso-motivo").textContent).toContain(`${MOTIVO_PISO}.`);
    clic(radio("coach"));
    expect(q("confirmar-cambiar-rol")).toBeNull();
    expect(p.acciones.cambiarRol).not.toHaveBeenCalled();
  });
});

describe("Equipo · variante de celular", () => {
  it("bajo 768 px el panel es la hoja inferior (`Sheet`), con los mismos radios", () => {
    esCelular = true;
    abrir(props());
    const hoja = pedir("acceso-hoja-co-n");
    expect(hoja.closest("dialog")).not.toBeNull();
    expect(hoja.closest("dialog")!.getAttribute("aria-modal")).toBe("true");
    expect(hoja.classList.contains("s-panel")).toBe(true);
    expect(hoja.textContent).toContain("Acceso de Nico G.");
    expect(caja!.querySelector(".s-acceso__panel")).toBeNull();
    expect(pedir("acceso-co-n").getAttribute("aria-expanded")).toBe("true");
    expect(hoja.querySelectorAll('[role="radiogroup"] input[type="radio"]')).toHaveLength(3);
    clic(radio("finanzas"));
    expect(pedir("acceso-fin-30").textContent).toBe("Por 30 días, hasta el 28 ene 2027");
  });
});

describe("Equipo · la pantalla con las pastillas", () => {
  const acciones = (extra: Partial<AccionesMiembro> = {}): AccionesMiembro => ({
    fijarFinanzas: vi.fn(() => ok(null)),
    cambiarRol: vi.fn(() => ok(null)),
    darDeBaja: vi.fn(() => ok(null)),
    pedirBaja: vi.fn(() => ok("p1")),
    bajaDirecta: vi.fn(() => ok(null)),
    votar: vi.fn(() => ok(null)),
    cancelarPedido: vi.fn(() => ok(null)),
    ...extra,
  });
  const vista = (extra: Partial<EquipoVistaProps> = {}): EquipoVistaProps => ({
    estado: "listo",
    datos: { miembros: [HEAD_A, HEAD_B, COACH_FIN], totalAlumnos: 52, invitaciones: [], pedidos: [], avisos: [] },
    permisos: HC,
    orgNombre: "GOZS",
    yoId: "hc-a",
    sinConexion: false,
    ahora: AHORA,
    catalogoHabilitado: true,
    onReintentar: vi.fn(),
    onInvitar: vi.fn(() => ok(null)),
    onInvitado: vi.fn(),
    onDescartarAviso: vi.fn(),
    onFijarCatalogo: vi.fn(),
    acciones: acciones(),
    ...extra,
  });

  it("el encabezado lleva el total de alumnos y cada fila su pastilla y su «Más opciones»", () => {
    montar(<EquipoVista {...vista()} />);
    expect(caja!.querySelector(".s-pag-cab__desc")!.textContent).toBe("GOZS · 52 alumnos");
    expect(pedir("equipo-fila-hc-a").textContent).toContain("Entrena · 30 alumnos · vos");
    expect(pedir("equipo-fila-hc-b").textContent).toContain("No entrena");
    // La fila ya no es un botón: adentro hay dos controles.
    expect(pedir("equipo-fila-co-n").tagName).toBe("DIV");
    expect(pedir("acceso-co-n").getAttribute("aria-label")).toBe("Acceso de Nico G.: Ve finanzas hasta el 12 ene 2027");
    expect(pedir("equipo-mas-co-n").getAttribute("aria-label")).toBe("Más opciones de Nico G.");
    // La fila con el panel abierto sube de capa con el token, sin número.
    expect(pedir("equipo-fila-co-n").className).toContain("has-[[aria-expanded=true]]:z-[var(--s-z-abierta)]");
  });

  it("«Más opciones» sigue abriendo las acciones de siempre (baja con reasignación)", () => {
    montar(<EquipoVista {...vista()} />);
    expect(q("panel-miembro")).toBeNull();
    clic(pedir("equipo-mas-co-n"));
    expect(pedir("panel-miembro").textContent).toContain("Nico G. · Coach");
    expect(pedir("opciones-miembro-co-n").textContent).toContain("Reasignar sus 12 alumnos a…");
    expect(pedir("miembro-dar-de-baja")).not.toBeNull();
  });

  it("«Pedir baja» desde el panel de acceso hace el pedido de verdad, con la pregunta de siempre", async () => {
    const a = acciones();
    montar(<EquipoVista {...vista({ acciones: a })} />);
    clic(pedir("acceso-hc-b"));
    clic(pedir("acceso-pedir-baja"));
    const pregunta = pedir("equipo-confirmar-pedir-baja");
    expect(pregunta.textContent).toContain("¿Pedir la baja de Marcos R.?");
    expect(pregunta.textContent).toContain("El pedido vence a los 7 días.");
    expect(a.pedirBaja).not.toHaveBeenCalled();
    clic(pedir("equipo-confirmar-pedir-baja-confirmar"));
    await asentar();
    expect(a.pedirBaja).toHaveBeenCalledWith("hc-b");
    expect(q("equipo-confirmar-pedir-baja")).toBeNull();
  });

  it("si el pedido falla, el motivo queda en la pregunta", async () => {
    const a = acciones({ pedirBaja: vi.fn(() => fallo("Ya hay un pedido de baja en curso")) });
    montar(<EquipoVista {...vista({ acciones: a })} />);
    clic(pedir("acceso-hc-b"));
    clic(pedir("acceso-pedir-baja"));
    clic(pedir("equipo-confirmar-pedir-baja-confirmar"));
    await asentar();
    expect(pedir("equipo-confirmar-pedir-baja").textContent).toContain("Ya hay un pedido de baja en curso");
  });

  it("con un pedido en curso, el panel lleva a «Más opciones», donde se ve y se vota", () => {
    const pedido: PedidoBajaHeadCoach = { id: "p1", afectadoId: "hc-b", solicitanteId: "hc-a", estado: "PENDIENTE", votos: [{ perfilId: "hc-a", nombre: "Gonzalo S.", aprobo: true }], necesarias: 2, venceEl: "2027-01-02T12:00:00Z" };
    montar(<EquipoVista {...vista({ datos: { ...vista().datos, pedidos: [pedido] } })} />);
    expect(pedir("equipo-baja-pendiente-hc-b").textContent).toBe("Baja pendiente 1/2");
    clic(pedir("acceso-hc-b"));
    clic(pedir("acceso-pedir-baja"));
    expect(q("equipo-confirmar-pedir-baja")).toBeNull();
    expect(pedir("panel-miembro").textContent).toContain("Falta 1 de 2 aprobaciones");
  });

  it("sin el total todavía (base anterior) el encabezado queda con el nombre solo", () => {
    montar(<EquipoVista {...vista({ datos: { ...vista().datos, totalAlumnos: null } })} />);
    expect(caja!.querySelector(".s-pag-cab__desc")!.textContent).toBe("GOZS");
  });
});
