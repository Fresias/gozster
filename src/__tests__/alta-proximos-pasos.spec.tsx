// @vitest-environment jsdom
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Alta · próximos pasos: el resultado del alta es una lista de pasos (cuenta creada, compartir el acceso,
 * asignar una rutina, registrar el cobro inicial y pedir el cuestionario).
 *
 * La ventana real (`InviteStudentModal`) sobre jsdom, con una red falsa que anota cada pedido: se completa el
 * formulario de siempre, se envía y se mira el tramo de éxito. El formulario no cambia; los pasos muestran lo
 * que ya pasó ahí y ofrecen lo que falta.
 */

const ALUMNO_ID = "20a1b2c3-d4e5-4f60-8a7b-9c0d1e2f3a4b";
const EMAIL = "nueva.persona@ficticio.test";
const CLAVE = "Temp-7xKq2Vn9";

const red = vi.hoisted(() => {
  const estado = {
    /** Respuesta 201 de `alta-alumno-directa`. */
    alta: {} as Record<string, unknown>,
    invocaciones: [] as { nombre: string; body: Record<string, unknown> }[],
    rpc: [] as { nombre: string; args: Record<string, unknown> }[],
    /** `actualizar_perfil_alumno` responde con error mientras valga `true`. */
    fallaPerfil: false,
  };
  const consulta: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "limit", "gte", "lte", "update", "insert", "upsert"]) consulta[m] = () => consulta;
  consulta.maybeSingle = async () => ({ data: null, error: null });
  consulta.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
    Promise.resolve({ data: [], error: null }).then(res, rej);
  const cliente = {
    functions: {
      invoke: async (nombre: string, opciones: { body: Record<string, unknown> }) => {
        estado.invocaciones.push({ nombre, body: opciones.body });
        return { data: estado.alta, error: null };
      },
    },
    rpc: async (nombre: string, args: Record<string, unknown>) => {
      estado.rpc.push({ nombre, args });
      if (nombre === "actualizar_perfil_alumno" && estado.fallaPerfil) return { data: null, error: { message: "sin señal" } };
      if (nombre === "asignar_suscripcion_y_cobro") {
        return { data: [{ contratacion_id: "20a1b2c3-0000-4000-8000-0000000000c1", cobro_id: "20a1b2c3-0000-4000-8000-0000000000c2" }], error: null };
      }
      return { data: {}, error: null };
    },
    from: () => consulta,
    auth: { getSession: async () => ({ data: { session: null }, error: null }) },
  };
  return { estado, cliente };
});

vi.mock("@/lib/supabase/browser", () => ({ createClient: () => red.cliente, SUPABASE_URL: "http://localhost", SUPABASE_ANON_KEY: "x" }));
vi.mock("@/lib/supabase/client", () => ({ supabase: red.cliente }));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: vi.fn(async () => true) }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));
// Las clases fijas son opcionales: sin horarios, la sección no aparece.
vi.mock("@/services/clases-fijas-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/clases-fijas-service")>()),
  listarHorariosActivos: async () => [],
}));
// El refresco de Cobros después del alta (lectura secundaria) no es parte de lo que se prueba acá.
vi.mock("@/services/alumnos-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/alumnos-service")>()),
  fetchFichaAlumnoComercialLazy: async () => null,
}));

// En la app el alta de Inicio se carga diferida (next/dynamic); acá se usa la ventana real.
vi.mock("@/components/coach/inicio/diferidos", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/coach/inicio/diferidos")>();
  const real = await import("@/components/coach/invite-student-modal");
  return { ...actual, InviteStudentModal: real.InviteStudentModal };
});

import { ModalesInicio } from "@/components/coach/inicio/modales-inicio";
import { InviteStudentModal, type InviteStudentModalProps } from "@/components/coach/invite-student-modal";

let raiz: Root | null = null;
let caja: HTMLDivElement | null = null;
let portapapeles: string[] = [];

const uno = <T extends Element = HTMLElement>(testid: string) => document.querySelector<T>(`[data-testid="${testid}"]`);
const debe = <T extends Element = HTMLElement>(testid: string): T => {
  const el = uno<T>(testid);
  if (!el) throw new Error(`falta [data-testid="${testid}"]`);
  return el;
};
/** Deja correr las promesas ya resueltas (sin temporizadores). */
const asentar = () => act(async () => { for (let i = 0; i < 40; i += 1) await Promise.resolve(); });
/** Clic y lo que el clic encadena (copiar, guardar): todo dentro del mismo `act`. */
const clic = (el: Element) =>
  act(async () => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  });
const escribir = (testid: string, valor: string) => {
  const campo = debe<HTMLInputElement>(testid);
  const fijar = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    fijar.call(campo, valor);
    campo.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const boton = (nombre: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === nombre) ?? null;

const paso = (id: string) => debe<HTMLLIElement>(`alta-proximos-pasos-${id}`);
const idsDePasos = () =>
  [...debe("alta-proximos-pasos").querySelectorAll(":scope > li")].map((li) => li.getAttribute("data-testid")!.replace("alta-proximos-pasos-", ""));
const estadoDe = (id: string) => paso(id).getAttribute("data-estado");
const datoDe = (id: string) => paso(id).querySelector(".s-paso__dato")?.textContent ?? "";
const pasoActual = () => debe("alta-proximos-pasos").querySelector(':scope > li[aria-current="step"]')?.getAttribute("data-testid");
const tituloVentana = () => document.getElementById("alta-alumno-modal-title")?.textContent?.trim() ?? "";
const textoVisible = () => debe("alta-alumno-dialog").textContent ?? "";

type Opciones = Partial<InviteStudentModalProps> & {
  /** Lo que el coach hace en el formulario antes de enviarlo. */
  alLlenar?: () => void | Promise<void>;
  nombre?: string;
};

async function montar(ventana: React.ReactElement) {
  caja = document.createElement("div");
  document.body.appendChild(caja);
  raiz = createRoot(caja);
  act(() => raiz!.render(ventana));
  await asentar();
}

/** Abre el alta, completa el formulario de siempre y lo envía: deja la ventana en el tramo de éxito. */
async function darDeAlta({ alLlenar, nombre, ...props }: Opciones = {}) {
  const onClose = props.onClose ?? vi.fn();
  const onInvited = props.onInvited ?? vi.fn(async () => {});
  await montar(<InviteStudentModal isOpen {...props} onClose={onClose} onInvited={onInvited} />);
  escribir("alta-email", EMAIL);
  if (nombre) escribir("alta-nombre", nombre);
  if (props.puedeRegistrarCobro !== false) escribir("alta-monto-suscripcion", "15000");
  await alLlenar?.();
  await clic(debe("invite-student-submit"));
  await asentar();
  debe("alta-alumno-success");
  return { onClose, onInvited };
}

/** El alta abierta desde Inicio, con el rol y el permiso de finanzas de quien mira (como GOZS-1768). */
function altaDesdeInicio(activeRole: string, veFinanzas: boolean) {
  const props = {
    quickSwapData: { isOpen: false },
    whatsappData: { isOpen: false },
    isAssignModalOpen: false,
    assignRoutineTarget: null,
    isInviteModalOpen: true,
    setIsInviteModalOpen: vi.fn(),
    altaPendienteRef: { current: null },
    setAlumnoNuevoId: vi.fn(),
    setAssignRoutineTarget: vi.fn(),
    activeRole,
    veFinanzas,
    sincronizarStudio: vi.fn(async () => {}),
    isBuilderModalVisible: false,
    nuevaRutinaPara: null,
    selectedAlumno: null,
    previewAlumno: null,
    alumnos: [],
    planes: [],
    isHistoricalLoadsOpen: false,
    historialCargas: [],
    isChatOpen: false,
    chatAlumno: null,
    isLiveInicio: false,
  };
  return <ModalesInicio {...(props as unknown as React.ComponentProps<typeof ModalesInicio>)} />;
}

/** Comparte el acceso (copia las credenciales) y avanza: recién ahí se cierra el paso. */
async function pasarElAcceso() {
  await clic(debe("alta-alumno-copiar"));
  await asentar();
  await clic(debe("alta-pasos-seguir"));
}

beforeEach(() => {
  // Relojes de mentira: ni el tilde de «copiado» ni el ajuste del historial al cerrar corren por su cuenta.
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Sin animación de salida: las ventanas se desmontan en el acto (como con «reducir movimiento»).
  vi.stubGlobal("matchMedia", (consulta: string) => ({
    matches: consulta.includes("prefers-reduced-motion"),
    media: consulta,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  portapapeles = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (texto: string) => void portapapeles.push(texto) },
  });
  red.estado.alta = { alumno_id: ALUMNO_ID, email: EMAIL, password_temporal: CLAVE, email_enviado: false, mensaje: "Alumno creado." };
  red.estado.invocaciones = [];
  red.estado.rpc = [];
  red.estado.fallaPerfil = false;
});

afterEach(() => {
  act(() => raiz?.unmount());
  caja?.remove();
  raiz = null;
  caja = null;
  // El historial vuelve a quedar sin entradas reservadas antes de soltar lo que quedó pendiente.
  window.history.replaceState(null, "");
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Alta · próximos pasos · lo que ya pasó en el formulario", () => {
  it("head coach con el cobro sin pagar: 5 pasos, la cuenta hecha, el acceso abierto y la cuota por cobrar con su monto", async () => {
    await darDeAlta({ nombre: "Persona Nueva" });

    expect(idsDePasos()).toEqual(["cuenta", "acceso", "rutina", "cobro", "cuestionario"]);
    expect(estadoDe("cuenta")).toBe("hecho");
    expect(datoDe("cuenta")).toBe(EMAIL);
    expect(pasoActual()).toBe("alta-proximos-pasos-acceso");
    expect(estadoDe("acceso")).toBe("actual");
    expect(estadoDe("rutina")).toBe("pendiente");
    expect(estadoDe("cobro")).toBe("pendiente");
    expect(debe("alta-success-cobro").textContent).toBe("$15.000 · Por vencer");
    expect(estadoDe("cuestionario")).toBe("pendiente");
    expect(datoDe("cuestionario")).toBe("Sin pedir");
    expect(debe("alta-pasos-titulo").textContent).toBe("Paso 2 de 5");
    expect(tituloVentana()).toBe("Persona Nueva ya tiene su cuenta");
    // El estado de cada paso también va en texto para el lector de pantalla.
    expect(paso("cuenta").querySelector(".s-sr")?.textContent).toBe(" (hecho)");
    // El formulario guardó como siempre y abrir el resultado no pidió nada más.
    expect(red.estado.invocaciones.map((i) => i.nombre)).toEqual(["alta-alumno-directa"]);
    expect(red.estado.rpc.map((r) => r.nombre)).toEqual(["actualizar_perfil_alumno", "asignar_suscripcion_y_cobro"]);
    expect(red.estado.rpc[1]!.args).toMatchObject({ p_alumno_id: ALUMNO_ID, p_monto: 15000, p_pagado: false });
  });

  it("head coach con el cobro ya registrado como pagado: el paso sale hecho, con monto, medio y «Pagada»", async () => {
    await darDeAlta({ alLlenar: () => clic(debe("alta-pago-realizado")) });

    expect(red.estado.rpc[1]!.args).toMatchObject({ p_monto: 15000, p_pagado: true });
    expect(estadoDe("cobro")).toBe("hecho");
    expect(debe("alta-success-cobro").textContent).toBe("$15.000 · Transferencia · Pagada");
    expect(paso("cobro").querySelector(".s-sr")?.textContent).toBe(" (hecho)");
    // Hecho, deja de ser opcional y de poder omitirse.
    expect(paso("cobro").textContent).not.toContain("Opcional");
    await clic(debe("alta-pasos-omitir"));
    expect(uno("alta-paso-casilla-cobro")).toBeNull();
    expect(uno("alta-paso-casilla-rutina")).not.toBeNull();
  });

  it("Coach (no registra pagos): sin paso de cobro ni monto, y sin llamar a la RPC de cobro", async () => {
    await darDeAlta({ puedeRegistrarCobro: false });

    expect(idsDePasos()).toEqual(["cuenta", "acceso", "rutina", "cuestionario"]);
    expect(uno("alta-proximos-pasos-cobro")).toBeNull();
    expect(uno("alta-success-cobro")).toBeNull();
    expect(textoVisible()).not.toContain("$");
    expect(textoVisible()).not.toMatch(/Registrar el cobro/);
    expect(debe("alta-pasos-titulo").textContent).toBe("Paso 2 de 4");
    expect(red.estado.rpc.map((r) => r.nombre)).not.toContain("asignar_suscripcion_y_cobro");
    // Sin confirmación de la base no se promete ningún aviso: queda la frase de siempre.
    expect(debe("alta-cobro-head-coach").textContent).toBe("El cobro inicial lo registra quien tiene acceso financiero.");
  });

  it("TRAMPA (GOZS-1768 en el resultado): desde Inicio, un coach con finanzas en solo lectura no ve paso de cobro ni monto", async () => {
    await montar(altaDesdeInicio("ENTRENADOR", true));
    expect(uno("alta-monto-suscripcion")).toBeNull();
    escribir("alta-email", EMAIL);
    await clic(debe("invite-student-submit"));
    await asentar();

    expect(idsDePasos()).toEqual(["cuenta", "acceso", "rutina", "cuestionario"]);
    expect(uno("alta-success-cobro")).toBeNull();
    expect(textoVisible()).not.toContain("$");
    expect(red.estado.rpc.map((r) => r.nombre)).not.toContain("asignar_suscripcion_y_cobro");
    // Inicio tiene la asignación de rutinas: el paso la ofrece.
    await pasarElAcceso();
    expect(uno("alta-paso-asignar-rutina")).not.toBeNull();
  });

  it("desde Inicio, el head coach sí tiene su paso de cobro", async () => {
    await montar(altaDesdeInicio("ADMIN", true));
    escribir("alta-email", EMAIL);
    escribir("alta-monto-suscripcion", "15000");
    await clic(debe("invite-student-submit"));
    await asentar();

    expect(idsDePasos()).toEqual(["cuenta", "acceso", "rutina", "cobro", "cuestionario"]);
    expect(debe("alta-success-cobro").textContent).toBe("$15.000 · Por vencer");
  });

  it("Coach: la línea del aviso al head coach aparece solo si la base lo registró", async () => {
    red.estado.alta = { ...red.estado.alta, aviso_head_coach: true };
    await darDeAlta({ puedeRegistrarCobro: false });

    expect(debe("alta-cobro-head-coach").textContent).toBe(
      "Le avisamos al head coach de esta alta para que registre el cobro inicial.",
    );
    expect(textoVisible()).not.toContain("$");
  });

  it("head coach: no ve la línea del aviso (el cobro es un paso suyo)", async () => {
    red.estado.alta = { ...red.estado.alta, aviso_head_coach: true };
    await darDeAlta();
    expect(uno("alta-cobro-head-coach")).toBeNull();
  });

  it("cuestionario pedido en el formulario: el paso sale hecho y dice que bloquea la app hasta que responda", async () => {
    await darDeAlta({ alLlenar: () => clic(debe("alta-pedir-cuestionario")) });

    expect(red.estado.rpc[0]!.args).toMatchObject({ p_cambios: { perfil: { cuestionario_requerido: true } } });
    expect(estadoDe("cuestionario")).toBe("hecho");
    expect(datoDe("cuestionario")).toBe("Pedido · bloquea la app hasta que responda");
    expect(tituloVentana()).not.toMatch(/puede entrenar/i);
    expect(textoVisible()).not.toMatch(/ya puede entrenar/i);
  });

  it("si el pedido del cuestionario no se guardó, el paso no sale hecho y lo vuelve a ofrecer", async () => {
    red.estado.fallaPerfil = true;
    await darDeAlta({ alLlenar: () => clic(debe("alta-pedir-cuestionario")) });

    expect(debe("alta-alumno-advertencias").textContent).toContain("el pedido del cuestionario inicial");
    expect(estadoDe("cuestionario")).toBe("pendiente");
    expect(datoDe("cuestionario")).toBe("Sin pedir");
  });
});

describe("Alta · próximos pasos · compartir el acceso", () => {
  it("la contraseña temporal está solo en ese paso; copiar lo marca hecho sin cerrarlo y al avanzar sale del documento", async () => {
    await darDeAlta();

    const campo = debe("alta-copiar-password");
    expect(paso("acceso").contains(campo)).toBe(true);
    expect(campo.textContent).toContain(CLAVE);
    expect(document.body.textContent!.split(CLAVE)).toHaveLength(2);
    expect(debe("alta-password-aviso").textContent).toMatch(/se muestra solo en este paso y no queda guardada/);
    expect(textoVisible()).not.toMatch(/seguir después desde su ficha/i);

    await clic(debe("alta-alumno-copiar"));
    await asentar();
    expect(portapapeles).toEqual([`Email: ${EMAIL}\nContraseña temporal: ${CLAVE}`]);
    expect(debe("alta-alumno-copiar").textContent).toContain("copiadas");
    // Hecho, pero sigue abierto: la contraseña sigue a mano hasta que el coach avanza.
    expect(estadoDe("acceso")).toBe("hecho");
    expect(datoDe("acceso")).toBe("Credenciales copiadas");
    expect(pasoActual()).toBe("alta-proximos-pasos-acceso");
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);

    await clic(debe("alta-pasos-seguir"));
    expect(uno("alta-sin-compartir")).toBeNull();
    expect(document.body.textContent).not.toContain(CLAVE);
    expect(document.body.innerHTML).not.toContain(CLAVE);
    expect(uno("alta-copiar-password")).toBeNull();
    expect(uno("alta-alumno-whatsapp")).toBeNull();
    expect(estadoDe("acceso")).toBe("hecho");
    expect(pasoActual()).toBe("alta-proximos-pasos-rutina");
    expect(debe("alta-pasos-titulo").textContent).toBe("Paso 3 de 5");
  });

  it("WhatsApp sigue siendo un enlace wa.me; abrirlo marca «WhatsApp abierto» (no «enviado») y no cierra el paso", async () => {
    await darDeAlta({ alLlenar: () => escribir("alta-telefono", "+54 9 11 5555-0000") });

    const enlace = debe<HTMLAnchorElement>("alta-alumno-whatsapp");
    expect(enlace.tagName).toBe("A");
    expect(enlace.getAttribute("href")).toMatch(/^https:\/\/wa\.me\/5491155550000\?text=/);
    expect(decodeURIComponent(enlace.getAttribute("href")!)).toContain(CLAVE);
    expect(enlace.getAttribute("target")).toBe("_blank");
    expect(enlace.getAttribute("rel")).toBe("noopener noreferrer");

    // jsdom no navega: se cancela el salto y queda lo que hace la ventana al abrir el enlace.
    enlace.addEventListener("click", (ev) => ev.preventDefault());
    await clic(enlace);
    expect(estadoDe("acceso")).toBe("hecho");
    expect(datoDe("acceso")).toBe("WhatsApp abierto");
    expect(datoDe("acceso")).not.toMatch(/enviad/i);
    expect(pasoActual()).toBe("alta-proximos-pasos-acceso");
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);
  });

  it("si el servidor mandó el mail, el acceso ya sale compartido y avanzar o cerrar no preguntan", async () => {
    red.estado.alta = { ...red.estado.alta, email_enviado: true, mensaje: `Alumno creado. Le enviamos sus credenciales a ${EMAIL}.` };
    const { onClose } = await darDeAlta();

    expect(estadoDe("acceso")).toBe("hecho");
    expect(datoDe("acceso")).toBe("Enviadas por mail");
    expect(paso("acceso").textContent).toContain(`Le enviamos sus credenciales a ${EMAIL}.`);
    await clic(debe<HTMLButtonElement>("alta-alumno-dialog").querySelector('[aria-label="Cerrar alta de alumno"]')!);
    expect(uno("alta-sin-compartir")).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("«Seguir» sin haber compartido avisa que la contraseña no se vuelve a mostrar; recién al confirmar se va", async () => {
    await darDeAlta();

    await clic(debe("alta-pasos-seguir"));
    const pregunta = debe("alta-sin-compartir");
    expect(pregunta.closest('[role="alertdialog"]')).not.toBeNull();
    expect(pregunta.textContent).toContain("¿Seguir sin compartir el acceso?");
    expect(pregunta.textContent).toContain("La contraseña temporal no se vuelve a mostrar.");
    expect(pasoActual()).toBe("alta-proximos-pasos-acceso");
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);

    await clic(debe("alta-sin-compartir-cancelar"));
    expect(uno("alta-sin-compartir")).toBeNull();
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);

    await clic(debe("alta-pasos-seguir"));
    await clic(debe("alta-sin-compartir-confirmar"));
    expect(document.body.innerHTML).not.toContain(CLAVE);
    expect(estadoDe("acceso")).toBe("omitido");
    expect(datoDe("acceso")).toBe("Sin compartir");
    expect(pasoActual()).toBe("alta-proximos-pasos-rutina");
  });

  it("cerrar con la X sin haber compartido pregunta antes (sin ventana nativa); «Listo» termina y cierra", async () => {
    const confirmar = vi.spyOn(window, "confirm");
    const { onClose } = await darDeAlta();

    await clic(debe("alta-alumno-dialog").querySelector('[aria-label="Cerrar alta de alumno"]')!);
    expect(debe("alta-sin-compartir").textContent).toContain("¿Cerrar sin compartir el acceso?");
    expect(onClose).not.toHaveBeenCalled();
    await clic(debe("alta-sin-compartir-cancelar"));
    expect(onClose).not.toHaveBeenCalled();
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);

    await clic(debe("alta-alumno-dialog").querySelector('[aria-label="Cerrar alta de alumno"]')!);
    await clic(debe("alta-sin-compartir-confirmar"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(confirmar).not.toHaveBeenCalled();
  });

  it("Escape y Atrás del navegador también preguntan antes de perder la contraseña", async () => {
    const { onClose } = await darDeAlta();

    await act(async () => {
      debe("alta-alumno-dialog").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(debe("alta-sin-compartir").textContent).toContain("¿Cerrar sin compartir el acceso?");
    await clic(debe("alta-sin-compartir-cancelar"));
    expect(uno("alta-sin-compartir")).toBeNull();

    // Atrás: el alta reservó su entrada de historial; al volver, el navegador la deja atrás y avisa con
    // `popstate`. La ventana pregunta en vez de cerrarse.
    expect((window.history.state as { gozNivel?: number } | null)?.gozNivel).toBe(1);
    await act(async () => {
      window.history.replaceState(null, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(debe("alta-sin-compartir").textContent).toContain("¿Cerrar sin compartir el acceso?");
    expect(onClose).not.toHaveBeenCalled();
    expect(debe("alta-copiar-password").textContent).toContain(CLAVE);
  });

  it("mientras la lista se sincroniza, lo que sale del alta espera; al terminar se habilita", async () => {
    let terminar: () => void = () => {};
    const onInvited = vi.fn(() => new Promise<void>((listo) => { terminar = listo; }));
    await darDeAlta({ onInvited, onAsignarRutina: vi.fn() });

    expect(boton("Listo")!.disabled).toBe(true);
    expect(boton("Dar de alta a otro alumno")!.disabled).toBe(true);
    // Compartir el acceso no espera a nadie.
    expect(debe<HTMLButtonElement>("alta-alumno-copiar").disabled).toBe(false);
    await pasarElAcceso();
    expect(debe<HTMLButtonElement>("alta-paso-asignar-rutina").disabled).toBe(true);

    await act(async () => {
      terminar();
      for (let i = 0; i < 40; i += 1) await Promise.resolve();
    });
    expect(boton("Listo")!.disabled).toBe(false);
    expect(debe<HTMLButtonElement>("alta-paso-asignar-rutina").disabled).toBe(false);
  });

  it("«Listo» tiene un solo sentido: termina y cierra, también con pasos sin hacer (contrato de los E2E del alta)", async () => {
    const { onClose } = await darDeAlta();

    expect([...document.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Listo")).toHaveLength(1);
    await clic(boton("Listo")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("«Dar de alta a otro alumno» (sin género) vuelve al formulario; sin haber compartido, pregunta antes", async () => {
    await darDeAlta();

    expect(boton("Dar de alta a otro")).toBeNull();
    expect(textoVisible()).not.toMatch(/alumna/i);
    await clic(boton("Dar de alta a otro alumno")!);
    expect(debe("alta-sin-compartir").textContent).toContain("¿Empezar otra alta sin compartir el acceso?");
    await clic(debe("alta-sin-compartir-confirmar"));
    expect(uno("alta-alumno-success")).toBeNull();
    expect(debe<HTMLInputElement>("alta-email").value).toBe("");
    expect(document.body.innerHTML).not.toContain(CLAVE);
  });
});

describe("Alta · próximos pasos · lo que falta", () => {
  it("«Asignar rutina» cierra el alta y recién entonces abre la asignación: no queda una ventana encima de otra", async () => {
    const orden: string[] = [];
    const onClose = vi.fn(() => void orden.push("cierra el alta"));
    const onAsignarRutina = vi.fn((id: string) => void orden.push(`asigna a ${id}`));
    await darDeAlta({ onClose, onAsignarRutina, onAbrirFicha: vi.fn() });
    await pasarElAcceso();

    expect(paso("rutina").textContent).toContain("Al asignarla se cierra el alta.");
    await clic(debe("alta-paso-asignar-rutina"));
    expect(orden).toEqual(["cierra el alta", `asigna a ${ALUMNO_ID}`]);
  });

  it("donde no hay asignación de rutinas (Alumnos), el paso lleva a la ficha y lo dice", async () => {
    const onAbrirFicha = vi.fn();
    const { onClose } = await darDeAlta({ onAbrirFicha });
    await pasarElAcceso();

    expect(uno("alta-paso-asignar-rutina")).toBeNull();
    expect(paso("rutina").textContent).toContain("Se asigna desde su ficha: al ir, se cierra el alta.");
    await clic(debe("alta-paso-ir-a-ficha"));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAbrirFicha).toHaveBeenCalledWith(ALUMNO_ID);
  });

  it("el cobro por cobrar se registra donde hoy se registra (la ficha): el paso lleva ahí, sin una hoja encima del alta", async () => {
    const onAbrirFicha = vi.fn();
    await darDeAlta({ onAbrirFicha });
    await pasarElAcceso();
    await clic(debe("alta-pasos-seguir")); // la rutina queda para después

    expect(pasoActual()).toBe("alta-proximos-pasos-cobro");
    expect(paso("cobro").textContent).toContain("La cuota quedó registrada sin pago. Cuando te pague, registrá el pago desde su ficha.");
    expect(uno("registrar-pago-dialog")).toBeNull();
    await clic(debe("alta-paso-ir-a-ficha"));
    expect(onAbrirFicha).toHaveBeenCalledWith(ALUMNO_ID);
    // Ningún paso registró un pago por su cuenta.
    expect(red.estado.rpc.map((r) => r.nombre)).toEqual(["actualizar_perfil_alumno", "asignar_suscripcion_y_cobro"]);
  });

  it("«Pedir cuestionario»: dice que bloquea la app, guarda con un solo pedido y el título no pasa a «Ya puede entrenar»", async () => {
    await darDeAlta({ puedeRegistrarCobro: false });
    await pasarElAcceso();
    await clic(debe("alta-pasos-seguir")); // la rutina queda para después
    expect(pasoActual()).toBe("alta-proximos-pasos-cuestionario");
    expect(paso("cuestionario").textContent).toContain("la app del alumno queda bloqueada hasta que responda");
    const antes = tituloVentana();
    const pedidosAntes = red.estado.rpc.length;

    // Dos clics seguidos mientras guarda hacen un solo pedido.
    const pedir = debe<HTMLButtonElement>("alta-paso-pedir-cuestionario");
    pedir.focus();
    await act(async () => {
      pedir.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      pedir.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      for (let i = 0; i < 40; i += 1) await Promise.resolve();
    });

    const nuevos = red.estado.rpc.slice(pedidosAntes);
    expect(nuevos).toEqual([
      { nombre: "actualizar_perfil_alumno", args: { p_alumno_id: ALUMNO_ID, p_cambios: { perfil: { cuestionario_requerido: true } } } },
    ]);
    expect(estadoDe("cuestionario")).toBe("hecho");
    expect(datoDe("cuestionario")).toBe("Pedido · bloquea la app hasta que responda");
    expect(tituloVentana()).toBe(antes);
    expect(textoVisible()).not.toMatch(/ya puede entrenar/i);
    expect(debe("alta-pasos-titulo").textContent).toBe("3 de 4 hechos · 1 para después");
    // El botón se fue con su paso: el foco pasa al pie en vez de perderse.
    expect(document.activeElement).toBe(boton("Listo"));
  });

  it("si pedir el cuestionario falla, lo dice con «No pudimos…», el paso sigue pendiente y un clic reintenta", async () => {
    await darDeAlta({ puedeRegistrarCobro: false });
    await pasarElAcceso();
    await clic(debe("alta-pasos-seguir"));

    red.estado.fallaPerfil = true;
    await clic(debe("alta-paso-pedir-cuestionario"));
    await asentar();
    expect(debe("alta-paso-cuestionario-error").textContent).toBe("No pudimos pedir el cuestionario. Revisá la conexión y probá de nuevo.");
    expect(estadoDe("cuestionario")).toBe("actual");
    expect(debe("alta-paso-pedir-cuestionario").textContent).toBe("Reintentar");

    red.estado.fallaPerfil = false;
    await clic(debe("alta-paso-pedir-cuestionario"));
    await asentar();
    expect(estadoDe("cuestionario")).toBe("hecho");
    expect(uno("alta-paso-cuestionario-error")).toBeNull();
  });
});

describe("Alta · próximos pasos · omitir", () => {
  it("«Omitir pasos» pone una casilla en lo que falta (no en la cuenta ni en el acceso) y lo destildado queda para después", async () => {
    await darDeAlta();

    expect(uno("alta-paso-casilla-rutina")).toBeNull();
    await clic(debe("alta-pasos-omitir"));
    expect(debe("alta-pasos-omitir").textContent).toBe("Volver a los pasos");
    expect(uno("alta-paso-casilla-cuenta")).toBeNull();
    expect(uno("alta-paso-casilla-acceso")).toBeNull();
    const casilla = debe<HTMLInputElement>("alta-paso-casilla-rutina");
    expect(casilla.checked).toBe(true);
    // La casilla tiene su rótulo: tocar el título la alterna.
    expect(document.querySelector(`label[for="${casilla.id}"]`)?.textContent).toBe("Asignar una rutina");

    await clic(casilla);
    expect(estadoDe("rutina")).toBe("omitido");
    expect(datoDe("rutina")).toBe("Para después");
    expect(paso("rutina").querySelector(".s-sr")?.textContent).toBe(" (para después)");
    expect(debe<HTMLInputElement>("alta-paso-casilla-rutina").checked).toBe(false);

    // Volver a tildarla lo trae de vuelta.
    await clic(debe("alta-paso-casilla-rutina"));
    expect(estadoDe("rutina")).toBe("pendiente");

    await clic(debe("alta-pasos-omitir"));
    expect(debe("alta-pasos-omitir").textContent).toBe("Omitir pasos");
    expect(uno("alta-paso-casilla-rutina")).toBeNull();
  });

  it("el último paso que queda no se omite: su casilla queda deshabilitada", async () => {
    await darDeAlta({ puedeRegistrarCobro: false });
    await pasarElAcceso();
    await clic(debe("alta-pasos-omitir"));

    expect(debe<HTMLInputElement>("alta-paso-casilla-rutina").disabled).toBe(false);
    await clic(debe("alta-paso-casilla-rutina"));
    expect(estadoDe("rutina")).toBe("omitido");
    const ultima = debe<HTMLInputElement>("alta-paso-casilla-cuestionario");
    expect(ultima.disabled).toBe(true);
    expect(ultima.checked).toBe(true);
    // La que se dejó para después se puede retomar.
    expect(debe<HTMLInputElement>("alta-paso-casilla-rutina").disabled).toBe(false);
  });

  it("«Seguir» deja para después el paso sin hacer; al terminar la lista queda «Listo» y el resumen de lo hecho", async () => {
    await darDeAlta();
    await pasarElAcceso();
    await clic(debe("alta-pasos-seguir")); // rutina
    await clic(debe("alta-pasos-seguir")); // cobro
    await clic(debe("alta-pasos-seguir")); // cuestionario

    expect(pasoActual()).toBeUndefined();
    expect(["rutina", "cobro", "cuestionario"].map(estadoDe)).toEqual(["omitido", "omitido", "omitido"]);
    expect(debe("alta-pasos-titulo").textContent).toBe("2 de 5 hechos · 3 para después");
    expect(debe("alta-success-cobro").textContent).toBe("$15.000 · Para después");
    expect(uno("alta-pasos-seguir")).toBeNull();
    expect(boton("Listo")).not.toBeNull();
    // Nada de minutos inventados ni «Listo» con otro sentido.
    expect(textoVisible()).not.toMatch(/\bmin\b|~/);
  });
});
