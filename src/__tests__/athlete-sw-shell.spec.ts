import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1441 (T-10): el componente cliente de /athlete que conversa con el service worker.
 * - `gozs:sin-sesion` (la revalidación del shell terminó en /login) → confirma con la identidad y,
 *   sin sesión, manda a /login. Sin esto, el shell servido desde caché saltea la redirección de proxy.ts.
 * - `ChunkLoadError` → descarta el shell guardado y recarga UNA sola vez.
 * - Con señal y en reposo → prefetch de las 4 pestañas de Athlete.
 */
const { mockObtenerIdentidad, mockPrefetch } = vi.hoisted(() => ({
  mockObtenerIdentidad: vi.fn(),
  mockPrefetch: vi.fn(),
}));

vi.mock("@/lib/supabase/browser", () => ({ createClient: () => ({ auth: {} }) }));
vi.mock("@/lib/identidad-alumno", () => ({
  obtenerIdentidadAlumno: (...a: unknown[]) => mockObtenerIdentidad(...a),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: mockPrefetch, push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/athlete",
}));

import { renderToStaticMarkup } from "react-dom/server";
import { AthleteSwShell, AvisoVersionNueva, MARCA_SHELL_DESCARTADO, hayVersionNueva } from "@/components/athlete/athlete-sw-shell";

type Oyente = (event: any) => void;

function crearNavegador({ online = true, conControlador = true, buildPagina = "build-a" } = {}) {
  const oyentesVentana = new Map<string, Oyente[]>();
  const oyentesSw = new Map<string, Oyente[]>();
  const sesion = new Map<string, string>();
  const replace = vi.fn();
  const reload = vi.fn();
  const postMessageSw = vi.fn((mensaje: unknown, puertos?: MessagePort[]) => {
    // El SW confirma por el puerto cuando terminó de borrar los documentos.
    puertos?.[0]?.postMessage({ ok: true });
    void mensaje;
  });
  const agregar = (m: Map<string, Oyente[]>) => (t: string, f: Oyente) => m.set(t, [...(m.get(t) ?? []), f]);
  const quitar = (m: Map<string, Oyente[]>) => (t: string, f: Oyente) =>
    m.set(t, (m.get(t) ?? []).filter((x) => x !== f));
  const reposo: Array<() => void> = [];
  const ventana = {
    requestIdleCallback: vi.fn((cb: () => void) => reposo.push(cb)),
    cancelIdleCallback: vi.fn(),
    location: { pathname: "/athlete/historial", search: "", replace, reload },
    addEventListener: agregar(oyentesVentana),
    removeEventListener: quitar(oyentesVentana),
    sessionStorage: {
      getItem: (k: string) => sesion.get(k) ?? null,
      setItem: (k: string, v: string) => void sesion.set(k, v),
      removeItem: (k: string) => void sesion.delete(k),
    },
    setTimeout,
    clearTimeout,
  };
  const navegador = {
    onLine: online,
    serviceWorker: {
      controller: conControlador ? { postMessage: postMessageSw } : null,
      addEventListener: agregar(oyentesSw),
      removeEventListener: quitar(oyentesSw),
    },
  };
  // GOZS-1593: <meta name="gozs-build"> de la página en pantalla.
  const documento = {
    querySelector: (sel: string) => (sel === 'meta[name="gozs-build"]' ? { content: buildPagina } : null),
  };
  const emitir = (m: Map<string, Oyente[]>, t: string, e: unknown) => (m.get(t) ?? []).forEach((f) => f(e));
  return {
    ventana,
    navegador,
    documento,
    sesion,
    replace,
    reload,
    postMessageSw,
    emitirVentana: (t: string, e: unknown) => emitir(oyentesVentana, t, e),
    emitirSw: (t: string, e: unknown) => emitir(oyentesSw, t, e),
    oyentesVentana,
    /** El navegador queda en reposo: corre los idle callbacks pendientes. */
    correrReposo: () => reposo.splice(0).forEach((cb) => cb()),
  };
}

let originales: Record<string, PropertyDescriptor | undefined> = {};
const limpiezas: Array<() => void> = [];

function montar(entorno: ReturnType<typeof crearNavegador>, Componente: () => unknown = AthleteSwShell) {
  for (const [k, v] of [
    ["window", entorno.ventana],
    ["navigator", entorno.navegador],
    ["sessionStorage", entorno.ventana.sessionStorage],
    ["document", entorno.documento],
  ] as const) {
    originales[k] = Object.getOwnPropertyDescriptor(globalThis, k);
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  const internals = (React as any).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const efectos: Array<() => void | (() => void)> = [];
  // useState mínimo: el valor persiste entre renders de este montaje (GOZS-1593).
  const estados: unknown[] = [];
  let indice = 0;
  const render = () => {
    const previo = internals.H;
    indice = 0;
    internals.H = {
      useEffect: (cb: () => void | (() => void)) => void efectos.push(cb),
      useState: (inicial: unknown) => {
        const i = indice++;
        if (!(i in estados)) estados[i] = inicial;
        return [estados[i], (v: unknown) => void (estados[i] = v)];
      },
    };
    try {
      return Componente() as unknown;
    } finally {
      internals.H = previo;
    }
  };
  const renderizado = render();
  for (const efecto of efectos.splice(0)) {
    const limpiar = efecto();
    if (typeof limpiar === "function") limpiezas.push(limpiar);
  }
  ultimoRender = () => {
    const r = render();
    efectos.length = 0; // los efectos ya corrieron en el montaje
    return r;
  };
  return renderizado;
}

let ultimoRender: () => unknown = () => null;

const tick = () => new Promise((r) => setImmediate(r));

beforeEach(() => {
  vi.useRealTimers();
  mockObtenerIdentidad.mockReset();
  mockPrefetch.mockReset();
  originales = {};
});

afterEach(() => {
  while (limpiezas.length) limpiezas.pop()!();
  for (const [k, d] of Object.entries(originales)) {
    if (d) Object.defineProperty(globalThis, k, d);
    else delete (globalThis as any)[k];
  }
});

describe("GOZS-1441: AthleteSwShell", () => {
  it("no pinta nada mientras no haya versión nueva", () => {
    expect(montar(crearNavegador())).toBeNull();
  });

  it("TRAMPA: gozs:sin-sesion sin sesión confirmada → reemplaza la página por /login con redirectTo", async () => {
    mockObtenerIdentidad.mockResolvedValue({ userId: null, error: { status: 401, message: "invalid JWT" } });
    const e = crearNavegador();
    montar(e);

    e.emitirSw("message", { data: { type: "gozs:sin-sesion" } });
    await tick();

    expect(mockObtenerIdentidad).toHaveBeenCalledTimes(1);
    expect(e.replace).toHaveBeenCalledWith("/login?redirectTo=%2Fathlete%2Fhistorial");
  });

  it("gozs:sin-sesion con la identidad confirmada → se queda en la página", async () => {
    mockObtenerIdentidad.mockResolvedValue({ userId: "11111111-1111-4111-8111-111111111111", error: null });
    const e = crearNavegador();
    montar(e);

    e.emitirSw("message", { data: { type: "gozs:sin-sesion" } });
    await tick();

    expect(e.replace).not.toHaveBeenCalled();
  });

  it("gozs:sin-sesion con fallo de red al confirmar → no expulsa al alumno (modo avión)", async () => {
    mockObtenerIdentidad.mockResolvedValue({ userId: null, error: new TypeError("Failed to fetch"), excepcion: true });
    const e = crearNavegador();
    montar(e);

    e.emitirSw("message", { data: { type: "gozs:sin-sesion" } });
    await tick();

    expect(e.replace).not.toHaveBeenCalled();
  });

  it("al montar avisa gozs:listo al SW, para recibir un gozs:sin-sesion que llegó antes de escuchar", () => {
    const e = crearNavegador();
    montar(e);

    expect(e.postMessageSw).toHaveBeenCalledWith({ type: "gozs:listo" });
  });

  it("ignora mensajes del SW que no son gozs:sin-sesion", async () => {
    const e = crearNavegador();
    montar(e);

    e.emitirSw("message", { data: { type: "otro" } });
    await tick();

    expect(mockObtenerIdentidad).not.toHaveBeenCalled();
  });

  it("ChunkLoadError → pide gozs:descartar-shell al SW, espera la confirmación y recarga una sola vez", async () => {
    const e = crearNavegador();
    montar(e);
    const error = Object.assign(new Error("Loading chunk 123 failed."), { name: "ChunkLoadError" });

    e.emitirVentana("unhandledrejection", { reason: error });
    await tick();
    await tick();

    const descartes = () => e.postMessageSw.mock.calls.filter((c) => (c[0] as { type?: string })?.type === "gozs:descartar-shell");
    expect(descartes()).toHaveLength(1);
    expect(e.reload).toHaveBeenCalledTimes(1);
    expect(e.sesion.get(MARCA_SHELL_DESCARTADO)).toBeTruthy();

    // Segundo ChunkLoadError en la misma sesión: no hay bucle de recargas.
    e.emitirVentana("error", { error, message: error.message });
    await tick();
    await tick();
    expect(e.reload).toHaveBeenCalledTimes(1);
    expect(descartes()).toHaveLength(1);
  });

  it("un error que no es de carga de chunk no descarta el shell ni recarga", async () => {
    const e = crearNavegador();
    montar(e);

    e.emitirVentana("error", { error: new TypeError("x is undefined"), message: "x is undefined" });
    e.emitirVentana("unhandledrejection", { reason: new Error("boom") });
    await tick();

    expect(e.postMessageSw).not.toHaveBeenCalledWith({ type: "gozs:descartar-shell" }, expect.anything());
    expect(e.reload).not.toHaveBeenCalled();
  });

  it("con señal y en reposo hace prefetch de las 4 pestañas de Athlete", () => {
    const e = crearNavegador({ online: true });
    montar(e);
    expect(mockPrefetch).not.toHaveBeenCalled(); // no compite con la carga: espera al reposo
    e.correrReposo();

    expect(mockPrefetch.mock.calls.map((c) => c[0]).sort()).toEqual(
      ["/athlete", "/athlete/clases", "/athlete/historial", "/athlete/progreso"].sort(),
    );
  });

  it("sin señal no hace prefetch hasta que vuelve la conexión", () => {
    const e = crearNavegador({ online: false });
    montar(e);
    e.correrReposo();
    expect(mockPrefetch).not.toHaveBeenCalled();

    e.navegador.onLine = true;
    e.emitirVentana("online", {});
    e.correrReposo();
    expect(mockPrefetch).toHaveBeenCalledTimes(4);
  });

  it("al desmontar deja de escuchar al SW y a la ventana", () => {
    const e = crearNavegador();
    montar(e);
    while (limpiezas.length) limpiezas.pop()!();

    for (const lista of e.oyentesVentana.values()) expect(lista).toHaveLength(0);
  });

  describe("GOZS-1593: aviso de versión nueva", () => {
    const html = (r: unknown) => renderToStaticMarkup(r as React.ReactElement);
    type Boton = React.ReactElement<{ onClick: () => void; "data-testid": string }>;
    const boton = (r: unknown, testId: string) =>
      (r as React.ReactElement<{ children: Boton[] }>).props.children.find((h) => h?.props?.["data-testid"] === testId)!;

    it("TRAMPA: el SW guardó otro build → muestra 'Hay una versión nueva · Actualizar' sin recargar", () => {
      const e = crearNavegador({ buildPagina: "build-a" });
      montar(e, AvisoVersionNueva);

      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-b" } });
      const salida = html(ultimoRender());

      expect(salida).toContain("Hay una versión nueva");
      expect(salida).toContain(">Actualizar</button>");
      expect(e.reload).not.toHaveBeenCalled();
    });

    it("tocar Actualizar recarga la página", () => {
      const e = crearNavegador({ buildPagina: "build-a" });
      montar(e, AvisoVersionNueva);
      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-b" } });

      boton(ultimoRender(), "aviso-version-nueva-actualizar").props.onClick();

      expect(e.reload).toHaveBeenCalledTimes(1);
    });

    it("'Ahora no' oculta el aviso sin recargar", () => {
      const e = crearNavegador({ buildPagina: "build-a" });
      montar(e, AvisoVersionNueva);
      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-b" } });

      boton(ultimoRender(), "aviso-version-nueva-ahora-no").props.onClick();

      expect(ultimoRender()).toBeNull();
      expect(e.reload).not.toHaveBeenCalled();
    });

    it("mismo build o build desconocido → no muestra el aviso", () => {
      const e = crearNavegador({ buildPagina: "build-a" });
      montar(e, AvisoVersionNueva);
      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-a" } });
      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "sin-build" } });
      expect(ultimoRender()).toBeNull();

      const sinMeta = crearNavegador({ buildPagina: "sin-build" });
      montar(sinMeta, AvisoVersionNueva);
      sinMeta.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-b" } });
      expect(ultimoRender()).toBeNull();
    });

    it("AthleteSwShell sigue sin pintar nada (el aviso va dentro del shell, debajo del encabezado)", () => {
      const e = crearNavegador({ buildPagina: "build-a" });
      montar(e);
      e.emitirSw("message", { data: { type: "gozs:version-guardada", build: "build-b" } });
      expect(ultimoRender()).toBeNull();
    });

    it("hayVersionNueva solo con dos builds conocidos y distintos", () => {
      expect(hayVersionNueva("b", "a")).toBe(true);
      expect(hayVersionNueva("a", "a")).toBe(false);
      expect(hayVersionNueva("sin-build", "a")).toBe(false);
      expect(hayVersionNueva("b", "sin-build")).toBe(false);
      expect(hayVersionNueva(undefined, "a")).toBe(false);
    });
  });
});
