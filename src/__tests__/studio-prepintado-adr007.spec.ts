/**
 * ADR-007 T10b (GOZS-1560) · pintura del Inicio de /studio antes de hidratar.
 *
 *   GIVEN el Inicio completo guardado al salir WHEN recarga la misma cuenta
 *   THEN el script inline pinta la copia en `#gozs-prepintado` antes de hidratar
 *
 *   GIVEN un entrenador que cierra sesión WHEN entra otra cuenta en el mismo navegador
 *   THEN no se pinta nada de la cuenta anterior (R-01): ni con la cookie de otra cuenta, ni sin
 *   sesión, ni después de `purgarSnapshotStudio()` (cierre de sesión, SIGNED_OUT, cambio de cuenta).
 *
 * El script se ejecuta tal cual viaja en el HTML (el mismo string), en un contexto `vm` con el DOM
 * mínimo que toca. El recorrido en navegador real (SW + recarga + retiro sin esqueletos) lo cubre
 * `tests/e2e/studio-recarga-prepintado.e2e.ts`.
 */
import * as vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CLAVE_PREPINTADO_STUDIO,
  diaPrepintado,
  guardarPrepintadoStudio,
  ID_PREPINTADO_STUDIO,
  SCRIPT_PREPINTADO_STUDIO,
  serializarMainStudio,
} from "@/lib/studio-prepintado";
import { purgarSnapshotStudio } from "@/lib/studio-snapshot-cache";
import { registrarGuardadoAlSalir } from "@/components/coach/use-prepintado-studio";

const COACH_A = "aaaaaaaa-0000-4000-8000-00000000000a";
const COACH_B = "bbbbbbbb-0000-4000-8000-00000000000b";
const HTML_INICIO = "<section><h1>Hola, Coach</h1><ul><li>Ana Snapshot</li></ul></section>";

function base64url(texto: string): string {
  return Buffer.from(texto, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Cookie de `@supabase/ssr`: `base64-` + JSON, partida en `.0` y `.1` como en producción. */
function cookieConUser(userId: string): string {
  const valor = `base64-${base64url(JSON.stringify({ access_token: "a.b.c", user: { id: userId } }))}`;
  const mitad = Math.ceil(valor.length / 2);
  return `otra=1; sb-proyecto-auth-token.1=${valor.slice(mitad)}; sb-proyecto-auth-token.0=${valor.slice(0, mitad)}`;
}

/** Variante sin `user`: el id sale del `sub` del JWT. */
function cookieConJwt(userId: string): string {
  const jwt = `${base64url("{}")}.${base64url(JSON.stringify({ sub: userId }))}.firma`;
  return `sb-proyecto-auth-token=${encodeURIComponent(JSON.stringify({ access_token: jwt }))}`;
}

function crearStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
  };
}

let storage: ReturnType<typeof crearStorage>;

/** El DOM que toca el script: el contenedor vacío que trae el documento estático. */
function correrScript(opciones: { cookie: string; ruta?: string; hidratado?: boolean }) {
  const host = { firstChild: null as unknown, innerHTML: "" };
  const [pathname, search = ""] = (opciones.ruta ?? "/studio").split(/(?=\?)/);
  const window = { localStorage: storage, __gozsHidratado: opciones.hidratado };
  const document = {
    cookie: opciones.cookie,
    getElementById: (id: string) => (id === ID_PREPINTADO_STUDIO ? host : null),
  };
  vm.runInNewContext(SCRIPT_PREPINTADO_STUDIO, {
    window,
    document,
    location: { pathname, search },
    atob: (s: string) => Buffer.from(s, "base64").toString("latin1"),
    TextDecoder,
    Intl,
  });
  return { host };
}

/** `<main>` del Inicio completo, tal como lo deja `serializarMainStudio`. */
function mainFalso(html = HTML_INICIO, pendiente = false) {
  return {
    cloneNode: () => ({
      querySelector: (sel: string) => (pendiente && sel.includes(".animate-pulse") ? {} : null),
      querySelectorAll: () => [],
      innerHTML: html,
    }),
  } as unknown as HTMLElement;
}

function guardar(userId = COACH_A) {
  return guardarPrepintadoStudio(userId, mainFalso(), { pathname: "/studio", search: "" });
}

beforeEach(() => {
  storage = crearStorage();
  (globalThis as unknown as { window: unknown }).window = { localStorage: storage };
});

afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window;
});

describe("GOZS-1560 · pintura previa del Inicio (script inline)", () => {
  it("GIVEN el Inicio guardado WHEN recarga la misma cuenta THEN pinta la copia antes de hidratar", () => {
    expect(guardar()).toBe(true);
    expect(correrScript({ cookie: cookieConUser(COACH_A) }).host.innerHTML).toBe(HTML_INICIO);
  });

  it("lee el id del `sub` del JWT cuando la cookie no trae `user` (misma regla que leerUsuarioIdDesdeCookieSupabase)", () => {
    guardar();
    expect(correrScript({ cookie: cookieConJwt(COACH_A) }).host.innerHTML).toBe(HTML_INICIO);
  });

  it("R-01: con la cookie de OTRA cuenta no pinta nada de la anterior y borra la copia", () => {
    guardar(COACH_A);
    const { host } = correrScript({ cookie: cookieConUser(COACH_B) });
    expect(host.innerHTML).toBe("");
    expect(storage.getItem(CLAVE_PREPINTADO_STUDIO)).toBeNull();
  });

  it("R-01: sin sesión (cookies borradas por cerrarSesion) no pinta y borra la copia", () => {
    guardar(COACH_A);
    expect(correrScript({ cookie: "" }).host.innerHTML).toBe("");
    expect(storage.getItem(CLAVE_PREPINTADO_STUDIO)).toBeNull();
  });

  it("R-01: purgarSnapshotStudio() (cierre de sesión, SIGNED_OUT, cambio de cuenta) borra la copia en el acto", async () => {
    guardar(COACH_A);
    const purga = purgarSnapshotStudio();
    // Sincrónico: ya no está aunque la purga de la Cache API siga en curso (antes del redirect).
    expect(storage.getItem(CLAVE_PREPINTADO_STUDIO)).toBeNull();
    await purga;
    expect(correrScript({ cookie: cookieConUser(COACH_A) }).host.innerHTML).toBe("");
  });

  it("otro día no se pinta: las «Clases de hoy» de ayer no pasan por las de hoy", () => {
    guardar();
    const entrada = JSON.parse(storage.getItem(CLAVE_PREPINTADO_STUDIO)!);
    expect(entrada.f).toBe(diaPrepintado());
    storage.setItem(CLAVE_PREPINTADO_STUDIO, JSON.stringify({ ...entrada, f: "2000-01-01" }));
    expect(correrScript({ cookie: cookieConUser(COACH_A) }).host.innerHTML).toBe("");
  });

  it("otra ruta (ficha abierta con ?alumno=) no usa la copia del Inicio", () => {
    guardar();
    expect(correrScript({ cookie: cookieConUser(COACH_A), ruta: "/studio?alumno=x" }).host.innerHTML).toBe("");
  });

  it("si React ya hidrató (script tardío) no pinta encima del contenido real", () => {
    guardar();
    expect(correrScript({ cookie: cookieConUser(COACH_A), hidratado: true }).host.innerHTML).toBe("");
  });

  it("no guarda un Inicio a medio cargar, otra sección ni sin cuenta", () => {
    expect(serializarMainStudio(mainFalso(HTML_INICIO, true))).toBeNull();
    expect(guardarPrepintadoStudio(COACH_A, mainFalso(HTML_INICIO, true), { pathname: "/studio", search: "" })).toBe(false);
    expect(guardarPrepintadoStudio(COACH_A, mainFalso(), { pathname: "/studio/agenda", search: "" })).toBe(false);
    expect(guardarPrepintadoStudio(null, mainFalso(), { pathname: "/studio", search: "" })).toBe(false);
    expect(storage.getItem(CLAVE_PREPINTADO_STUDIO)).toBeNull();
  });
});

describe("GOZS-1608 · un solo guardado por salida", () => {
  let ventana: EventTarget;
  let documento: EventTarget & { visibilityState: string };
  let guardados: number;
  let soltar: () => void;

  const cambiarVisibilidad = (estado: "visible" | "hidden") => {
    documento.visibilityState = estado;
    documento.dispatchEvent(new Event("visibilitychange"));
  };
  const pagehide = () => ventana.dispatchEvent(new Event("pagehide"));

  beforeEach(() => {
    ventana = new EventTarget();
    documento = Object.assign(new EventTarget(), { visibilityState: "visible" });
    const g = globalThis as unknown as { window: unknown; document: unknown };
    g.window = ventana;
    g.document = documento;
    guardados = 0;
    soltar = registrarGuardadoAlSalir(() => void guardados++);
  });

  afterEach(() => {
    delete (globalThis as unknown as { document?: unknown }).document;
  });

  it("recarga (pagehide + visibilitychange): guarda una vez", () => {
    pagehide();
    cambiarVisibilidad("hidden");
    expect(guardados).toBe(1);
  });

  it("pestaña que se oculta: guarda cada vez, y no al volver", () => {
    cambiarVisibilidad("hidden");
    cambiarVisibilidad("visible");
    expect(guardados).toBe(1);
    cambiarVisibilidad("hidden");
    expect(guardados).toBe(2);
  });

  it("pestaña ya oculta que se cierra: guarda lo que cambió mientras estaba oculta", () => {
    cambiarVisibilidad("hidden");
    pagehide();
    expect(guardados).toBe(2);
  });

  it("vuelve desde bfcache: la próxima salida guarda de nuevo", () => {
    pagehide();
    cambiarVisibilidad("hidden");
    cambiarVisibilidad("visible");
    cambiarVisibilidad("hidden");
    expect(guardados).toBe(2);
  });

  it("al desmontar deja de escuchar", () => {
    soltar();
    pagehide();
    cambiarVisibilidad("hidden");
    expect(guardados).toBe(0);
  });
});
