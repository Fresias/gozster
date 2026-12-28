import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1449 (T-25) · La hoja «Más» del armazón va diferida. Sin red y sin su chunk, tocar «Más» no
 * puede tirar abajo Studio: el armazón queda con un aviso y, cuando vuelve la red, la hoja abre sin
 * recargar (el chunk se vuelve a pedir).
 */

const red = vi.hoisted(() => ({ sinRed: true, pedidosHoja: 0 }));

/** Cliente de Supabase que responde vacío a todo (el armazón solo lee sesión, chat y conteos). */
const cliente = vi.hoisted(() => {
  const vacio = { data: null, error: null, count: 0 };
  const cadena: any = new Proxy(() => cadena, {
    get: (_t, prop) => {
      if (prop === "then") return (ok: (v: unknown) => unknown) => Promise.resolve({ ...vacio, data: [] }).then(ok);
      return cadena;
    },
    apply: () => cadena,
  });
  return {
    auth: {
      getUser: async () => ({ data: { user: null }, error: null }),
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: () => cadena,
    rpc: async () => vacio,
    channel: () => ({ on() { return this; }, subscribe() { return this; } }),
    removeChannel: () => {},
  };
});

vi.mock("@/lib/supabase/client", () => ({ supabase: cliente, createClient: () => cliente }));
vi.mock("@/lib/supabase/browser", () => ({ createClient: () => cliente }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/studio/agenda",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, prefetch: _p, children, ...rest }: { href: string; prefetch?: boolean; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

// El chunk de la hoja: sin red, importarlo falla (como un `ChunkLoadError`); con red, trae la hoja.
vi.mock("@/components/coach/studio-shell-mas", () => {
  red.pedidosHoja++;
  if (red.sinRed) throw new TypeError("Failed to fetch dynamically imported module");
  return {
    HojaMasStudio: ({ open }: { open: boolean }) =>
      open ? <div data-testid="hoja-mas-abierta">Menú de Coach Studio</div> : null,
  };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { StudioShell } from "@/components/coach/studio-shell";

(globalThis as any).React = React;

/** Lo mínimo del navegador que usa el armazón (ancho, eventos de conexión, almacenamiento). */
function instalarEntornoBrowser() {
  const sinEventos = { addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal("window", {
    ...sinEventos,
    matchMedia: () => ({ matches: false, media: "", ...sinEventos }),
    dispatchEvent: () => true,
    scrollY: 0,
    location: { search: "", pathname: "/studio/agenda", replace: vi.fn() },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  });
  vi.stubGlobal("document", {
    ...sinEventos,
    getElementById: () => null,
    querySelector: () => null,
    documentElement: { classList: { add: () => {}, remove: () => {} }, dataset: {} },
    cookie: "",
  });
  vi.stubGlobal("navigator", { onLine: false, userAgent: "Mozilla/5.0 Chrome/130.0" });
  vi.stubGlobal("CSS", { supports: () => false });
}

beforeEach(() => {
  red.sinRed = true;
  red.pedidosHoja = 0;
  instalarEntornoBrowser();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GOZS-1449 · Escenario trampa: «Más» sin red y sin su chunk", () => {
  it("GIVEN Studio sin señal y la hoja «Más» nunca cargada WHEN se toca «Más» THEN el armazón queda con un aviso; al volver la red, «Reintentar» abre la hoja sin recargar", async () => {
    const vista = render(
      <StudioShell isLiveMode>
        <div data-testid="seccion-agenda">Agenda</div>
      </StudioShell>,
    );

    fireEvent.click(vista.getByLabelText("Más"));

    const aviso = await vi.waitFor(() => vista.getByTestId("studio-mas-error"));
    expect(aviso.textContent).toContain("Sin conexión: no pudimos abrir el menú.");
    // El armazón y la sección siguen en pantalla: el error no subió a la raíz.
    expect(vista.getByTestId("studio-mobile-bottom-nav")).toBeTruthy();
    expect(vista.getByTestId("seccion-agenda")).toBeTruthy();
    expect(vista.queryByTestId("hoja-mas-abierta")).toBeNull();
    expect(vista.queryByTestId("studio-mas-cargando")).toBeNull();
    const pedidosSinRed = red.pedidosHoja;
    expect(pedidosSinRed).toBeGreaterThanOrEqual(1);

    // Vuelve la red: «Reintentar» vuelve a pedir el chunk y abre la hoja.
    red.sinRed = false;
    fireEvent.click(vista.getByTestId("studio-mas-reintentar"));

    await vi.waitFor(() => expect(vista.getByTestId("hoja-mas-abierta")).toBeTruthy());
    expect(red.pedidosHoja).toBeGreaterThan(pedidosSinRed);
    // El aviso sale con su animación (`data-saliendo`) y recién después se desmonta.
    const saliendo = vista.queryByTestId("studio-mas-error");
    if (saliendo) expect(saliendo.getAttribute("data-saliendo")).toBe("");
    await vi.waitFor(() => expect(vista.queryByTestId("studio-mas-error")).toBeNull());
    vista.unmount();
  });
});
