/**
 * ADR-007 T10a (GOZS-1559) · Cambio de pestaña en /studio sin servidor.
 *
 * Re-dogfood T08: cada cambio Inicio → Cobros → Auditoría → Cobros hacía un `GET /studio/<tab>?_rsc=`
 * (todos los enlaces con `prefetch={false}`), la URL cambiaba recién con la respuesta (100–175 ms), al
 * volver se repetían las lecturas de la sección y el arranque pedía 2 `_rsc` de precalentado a Rutinas.
 *
 * Entre secciones cliente (Inicio, Agenda, Rutinas, Cobros, Auditoría) el armazón ahora cambia la URL
 * con `history.pushState` en el mismo clic y `SeccionCliente` pinta la sección desde su módulo.
 * El tiempo real (< 30 ms) y el 0 `_rsc` contra el router de Next los mide `tests/e2e/studio-instant-nav.e2e.ts`.
 */

import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ pathname: "/studio" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

// Las secciones reales se prueban en sus specs; acá solo importa cuál se pinta y cuándo se pide su módulo.
const seccionFalsa = vi.hoisted(() => (ruta: string, exportName: string) => ({
  [exportName]: () =>
    (globalThis as unknown as { React: typeof import("react") }).React.createElement("div", { "data-testid": `seccion:${ruta}` }),
}));
vi.mock("@/components/coach/secciones/inicio-studio", () => seccionFalsa("/studio", "InicioStudio"));
vi.mock("@/components/coach/secciones/agenda-studio", () => seccionFalsa("/studio/agenda", "AgendaStudio"));
vi.mock("@/components/coach/secciones/rutinas-studio", () => seccionFalsa("/studio/rutinas", "RutinasStudio"));
vi.mock("@/components/coach/secciones/cobros-studio", () => seccionFalsa("/studio/cobros", "CobrosStudioCliente"));
vi.mock("@/components/coach/secciones/auditoria-studio", () => seccionFalsa("/studio/auditoria", "AuditoriaStudio"));
vi.mock("@/store/use-coach-studio", () => ({
  useCoachStudioStore: { getState: () => ({ asegurarPlanesRutinas: async () => {} }) },
}));

import { SeccionCliente } from "@/components/coach/secciones/seccion-cliente";
import { olvidarIntencionStudio, pedirEnLaIntencion } from "@/lib/intencion-studio";
import {
  cargarSeccionCliente,
  destinoEnCliente,
  marcarSeccionClienteMontada,
  navegarDesdeClic,
  olvidarNavegacionStudio,
  precargarSeccionesCliente,
  seccionCargada,
} from "@/lib/navegacion-studio";

(globalThis as unknown as { React: typeof React }).React = React;

type Ocioso = () => void;
let ociosos: Ocioso[];
let pushState: ReturnType<typeof vi.fn>;
const ventanaPrevia = (globalThis as { window?: unknown }).window;

beforeEach(() => {
  olvidarNavegacionStudio();
  olvidarIntencionStudio();
  nav.pathname = "/studio";
  ociosos = [];
  pushState = vi.fn();
  (globalThis as { window?: unknown }).window = {
    history: { pushState },
    scrollTo: vi.fn(),
    requestIdleCallback: (cb: Ocioso) => ociosos.push(cb),
    cancelIdleCallback: vi.fn(),
  };
});

afterEach(() => {
  (globalThis as { window?: unknown }).window = ventanaPrevia;
  olvidarNavegacionStudio();
});

function enlace(href: string, atributos: Record<string, string> = {}) {
  const a = {
    getAttribute: (n: string) => (n === "href" ? href : atributos[n] ?? null),
    hasAttribute: (n: string) => n in atributos,
  };
  return { closest: (sel: string) => (sel === "a[href]" ? a : null) };
}

function clic(href: string, extra: Partial<Record<"button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey", number | boolean>> = {}, atributos?: Record<string, string>) {
  const preventDefault = vi.fn();
  return {
    evento: {
      defaultPrevented: false,
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      ...extra,
      target: enlace(href, atributos) as unknown as EventTarget,
      preventDefault,
    } as Parameters<typeof navegarDesdeClic>[0],
    preventDefault,
  };
}

describe("GOZS-1559 · el clic entre secciones cliente cambia la URL sin el servidor", () => {
  it.each([
    ["/studio", "/studio/cobros"],
    ["/studio/cobros", "/studio/auditoria"],
    ["/studio/auditoria", "/studio/cobros"],
    ["/studio/cobros", "/studio"],
    ["/studio", "/studio/rutinas"],
    ["/studio/rutinas", "/studio/agenda"],
  ])("GIVEN una sección cliente montada en %s WHEN el coach hace clic en %s THEN pushState en el mismo clic y next/link no navega", (desde, hacia) => {
    marcarSeccionClienteMontada();
    const { evento, preventDefault } = clic(hacia);

    expect(navegarDesdeClic(evento, desde)).toBe(true);

    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledTimes(1);
    expect(pushState).toHaveBeenCalledWith(null, "", hacia);
  });

  it.each([
    ["destino con datos del servidor (Métricas)", "/studio", "/studio/dashboard", {}, undefined],
    ["la página actual no es sección cliente (Ranking)", "/studio/ranking-funcional", "/studio/cobros", {}, undefined],
    ["misma pestaña (la ficha abierta la cierra el enlace)", "/studio", "/studio", {}, undefined],
    ["enlace con parámetros", "/studio", "/studio/auditoria?entidad=cobros", {}, undefined],
    ["Ctrl+clic (otra pestaña del navegador)", "/studio", "/studio/cobros", { ctrlKey: true }, undefined],
    ["clic medio", "/studio", "/studio/cobros", { button: 1 }, undefined],
    ["target=_blank", "/studio", "/studio/cobros", {}, { target: "_blank" }],
  ] as const)("GIVEN %s THEN sigue la navegación de siempre", (_caso, desde, hacia, extra, atributos) => {
    marcarSeccionClienteMontada();
    const { evento, preventDefault } = clic(hacia, extra, atributos);

    expect(navegarDesdeClic(evento, desde)).toBe(false);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(pushState).not.toHaveBeenCalled();
  });

  it("GIVEN ninguna SeccionCliente montada (el árbol de Next es otra página) THEN no se cambia la URL en el cliente", () => {
    const desmontar = marcarSeccionClienteMontada();
    desmontar();
    expect(destinoEnCliente("/studio/cobros", "/studio")).toBeNull();
    expect(navegarDesdeClic(clic("/studio/cobros").evento, "/studio")).toBe(false);
    expect(pushState).not.toHaveBeenCalled();
  });
});

describe("GOZS-1559 · SeccionCliente pinta la sección de la URL", () => {
  it("GIVEN la URL de su ruta THEN pinta su página prerenderizada (children)", () => {
    nav.pathname = "/studio";
    const html = renderToStaticMarkup(
      <SeccionCliente ruta="/studio">
        <div data-testid="pagina-inicio" />
      </SeccionCliente>,
    );
    expect(html).toContain("pagina-inicio");
  });

  it("GIVEN el armazón cambió la URL a Cobros sobre la página de Inicio WHEN el módulo ya llegó THEN pinta Cobros en el mismo render, sin esqueleto", async () => {
    await cargarSeccionCliente("/studio/cobros");
    nav.pathname = "/studio/cobros";
    const html = renderToStaticMarkup(
      <SeccionCliente ruta="/studio">
        <div data-testid="pagina-inicio" />
      </SeccionCliente>,
    );
    expect(html).toContain("seccion:/studio/cobros");
    expect(html).not.toContain("pagina-inicio");
    expect(html).not.toContain("studio-loading-skeleton");
  });
});

describe("GOZS-1559 · arranque e intención sin _rsc", () => {
  it("GIVEN el arranque de /studio WHEN el navegador queda ocioso THEN se cargan los módulos de las secciones cliente y no se precalienta ninguna ruta", async () => {
    const rutas = ["/studio", "/studio/agenda", "/studio/rutinas", "/studio/cobros", "/studio/auditoria"] as const;
    const cancelar = precargarSeccionesCliente();
    // Nada en el arranque: recién con el navegador ocioso.
    for (const ruta of rutas) expect(seccionCargada(ruta)).toBeUndefined();
    for (const correr of ociosos) correr();
    // Todas, la actual incluida: volver a ella desde otra sección no pasa por `React.lazy`.
    await vi.waitFor(() => {
      for (const ruta of rutas) expect(seccionCargada(ruta)).toBeDefined();
    });
    cancelar();
  });

  it("GIVEN una sección cliente montada WHEN el coach señala otra THEN la intención no pide la ruta al router (sería un _rsc)", () => {
    marcarSeccionClienteMontada();
    const router = { prefetch: vi.fn() };
    pedirEnLaIntencion("/studio/cobros", "/studio", router);
    pedirEnLaIntencion("/studio/rutinas", "/studio", router);
    expect(router.prefetch).not.toHaveBeenCalled();
  });

  it("GIVEN una página que no es sección cliente (Ranking) WHEN el coach señala Cobros THEN la intención sigue precargando la ruta", () => {
    const router = { prefetch: vi.fn() };
    pedirEnLaIntencion("/studio/cobros", "/studio/ranking-funcional", router);
    expect(router.prefetch).toHaveBeenCalledWith("/studio/cobros", { kind: "full" });
  });
});
