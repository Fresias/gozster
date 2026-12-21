import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1699 · ícono de novedades en el encabezado de Studio con pop-up del changelog estático.
 * Athlete no lo lleva (solo el aviso de versión nueva de GOZS-1593).
 */
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { NovedadesStudio } from "@/components/coach/novedades-studio";
import { StudioShell } from "@/components/coach/studio-shell";
import { AthleteShell } from "@/components/athlete/athlete-shell";
import {
  CLAVE_NOVEDADES_VISTAS,
  NOVEDADES_STUDIO,
  contarNovedadesSinLeer,
  type NovedadStudio,
} from "@/lib/novedades-studio";

const NOVEDADES: NovedadStudio[] = [
  { id: "n3", fecha: "2026-12-20", titulo: "Tercera novedad", detalle: "Detalle de la tercera." },
  { id: "n2", fecha: "2026-12-10", titulo: "Segunda novedad", detalle: "Detalle de la segunda." },
  { id: "n1", fecha: "2026-12-01", titulo: "Primera novedad", detalle: "Detalle de la primera." },
];

let almacen: Map<string, string>;

beforeEach(() => {
  almacen = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => almacen.get(k) ?? null,
    setItem: (k: string, v: string) => void almacen.set(k, v),
    removeItem: (k: string) => void almacen.delete(k),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GOZS-1699 · changelog estático", () => {
  it("cuenta sin leer las novedades más nuevas que la última vista", () => {
    expect(contarNovedadesSinLeer(null, NOVEDADES)).toBe(3);
    expect(contarNovedadesSinLeer("n2", NOVEDADES)).toBe(1);
    expect(contarNovedadesSinLeer("n3", NOVEDADES)).toBe(0);
    // Una vista que ya no existe en la lista: todas cuentan como nuevas.
    expect(contarNovedadesSinLeer("borrada", NOVEDADES)).toBe(3);
  });

  it("el changelog real tiene ids únicos, fechas válidas y va de la más nueva a la más vieja", () => {
    expect(NOVEDADES_STUDIO.length).toBeGreaterThan(0);
    const ids = NOVEDADES_STUDIO.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const n of NOVEDADES_STUDIO) {
      expect(n.fecha).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(n.fecha))).toBe(false);
      expect(n.titulo.trim()).not.toBe("");
      expect(n.detalle.trim()).not.toBe("");
    }
    const fechas = NOVEDADES_STUDIO.map((n) => n.fecha);
    expect([...fechas].sort().reverse()).toEqual(fechas);
  });
});

describe("GOZS-1699 · ícono de novedades", () => {
  it("GIVEN novedades sin leer WHEN se carga THEN el ícono muestra el indicador", () => {
    const r = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(r.getByTestId("topbar-novedades-btn").getAttribute("aria-label")).toBe("Novedades, 3 sin leer");
    expect(r.queryByTestId("topbar-novedades-dot")).not.toBeNull();
  });

  it("GIVEN todas leídas WHEN se carga THEN no hay indicador", () => {
    almacen.set(CLAVE_NOVEDADES_VISTAS, "n3");
    const r = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(r.getByTestId("topbar-novedades-btn").getAttribute("aria-label")).toBe("Novedades");
    expect(r.queryByTestId("topbar-novedades-dot")).toBeNull();
  });

  it("GIVEN una novedad nueva publicada después de la última vista THEN vuelve el indicador", () => {
    almacen.set(CLAVE_NOVEDADES_VISTAS, "n2");
    const r = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(r.getByTestId("topbar-novedades-btn").getAttribute("aria-label")).toBe("Novedades, 1 sin leer");
    expect(r.queryByTestId("topbar-novedades-dot")).not.toBeNull();
  });

  it("GIVEN el ícono WHEN se pulsa THEN abre el pop-up con el listado y las marca como leídas", () => {
    const r = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(r.queryByText("Tercera novedad")).toBeNull();

    fireEvent.click(r.getByTestId("topbar-novedades-btn"));

    const lista = r.getByTestId("topbar-novedades-lista");
    expect(lista.textContent).toContain("Tercera novedad");
    expect(lista.textContent).toContain("Segunda novedad");
    expect(lista.textContent).toContain("Primera novedad");
    expect(lista.textContent).toContain("Detalle de la segunda.");
    expect(r.queryByTestId("topbar-novedades-dot")).toBeNull();
    expect(r.getByTestId("topbar-novedades-btn").getAttribute("aria-label")).toBe("Novedades");
    expect(almacen.get(CLAVE_NOVEDADES_VISTAS)).toBe("n3");

    // Al volver a cargar Studio ya no hay indicador.
    const otra = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(otra.queryByTestId("topbar-novedades-dot")).toBeNull();
  });

  it("sin almacenamiento disponible no rompe: muestra el indicador y se apaga al abrir", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
    });
    const r = render(<NovedadesStudio novedades={NOVEDADES} />);
    expect(r.queryByTestId("topbar-novedades-dot")).not.toBeNull();
    fireEvent.click(r.getByTestId("topbar-novedades-btn"));
    expect(r.queryByTestId("topbar-novedades-dot")).toBeNull();
  });
});

describe("GOZS-1699 · dónde aparece", () => {
  it("GIVEN el header de Studio THEN guarda el lugar del ícono en el HTML inicial (fuera del JS inicial)", () => {
    const html = renderToStaticMarkup(
      <StudioShell>
        <div>contenido</div>
      </StudioShell>,
    );
    const encabezados = html.match(/<header[\s\S]*?<\/header>/g) ?? [];
    expect(encabezados.length).toBe(2);
    for (const cab of encabezados) expect(cab).toContain('class="s-cab__hueco"');
  });

  it("GIVEN Studio cargado THEN el header muestra el ícono de novedades (escritorio y celular)", async () => {
    // Entorno node: lo mínimo de `window` que usan los efectos del armazón al montar.
    const sinAccion = () => {};
    vi.stubGlobal("window", {
      matchMedia: () => ({ matches: false, addEventListener: sinAccion, removeEventListener: sinAccion }),
      addEventListener: sinAccion,
      removeEventListener: sinAccion,
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: sinAccion,
      scrollY: 0,
      location: { pathname: "/studio", search: "" },
    });
    const r = render(
      <StudioShell>
        <div>contenido</div>
      </StudioShell>,
    );
    await vi.dynamicImportSettled();
    expect(r.getByTestId("topbar-novedades-btn").getAttribute("aria-label")).toMatch(/^Novedades/);
    expect(r.getByTestId("mobile-novedades-btn").getAttribute("aria-label")).toMatch(/^Novedades/);
  });

  it("GIVEN Athlete THEN no tiene ese ícono", () => {
    const html = renderToStaticMarkup(
      <AthleteShell>
        <div>contenido</div>
      </AthleteShell>,
    );
    expect(html).not.toContain("novedades-btn");
    expect(html).not.toContain('aria-label="Novedades');
  });
});
