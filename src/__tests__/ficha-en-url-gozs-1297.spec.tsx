import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1297 · La ficha del alumno vive en la URL (`/studio?alumno=<id>`).
 * Unidad: el helper abre y cierra con pushState dentro de una Transition con su tipo.
 * Render: el armazón y la vista leen la ficha de la URL (enlace directo, aria-current y título).
 * La animación real (tipo `ficha-entra`, avatar que viaja, scroll) se verifica en
 * tests/e2e/studio-ficha-url-gozs-1297.e2e.ts.
 */

const transiciones = vi.hoisted(() => ({ tipos: [] as string[], dentro: false, pushes: [] as Array<{ url: string; tipos: string[]; dentro: boolean }> }));

vi.mock("react", async (importOriginal) => {
  const mod = await importOriginal<typeof import("react")>();
  return {
    ...mod,
    startTransition: (fn: () => void) => {
      transiciones.dentro = true;
      transiciones.tipos = [];
      try {
        fn();
      } finally {
        transiciones.dentro = false;
      }
    },
    addTransitionType: (tipo: string) => {
      transiciones.tipos.push(tipo);
    },
  };
});

const url = vi.hoisted(() => ({ params: new URLSearchParams(), pathname: "/studio" }));
// GOZS-1449: la ficha va diferida (next/dynamic); este spec renderiza con renderToString, que no espera
// al chunk. El SSR del diferido lo cubre studio-modulos-diferidos.spec.tsx; acá se usa la ficha directa.
vi.mock("@/components/coach/student-detail-diferida", async () => {
  const { StudentDetail } = await import("@/components/coach/student-detail");
  return { StudentDetailDiferida: StudentDetail, precargarFichaAlumno: () => {} };
});
vi.mock("next/navigation", () => ({
  usePathname: () => url.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => url.params,
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "coach-1297", email: "coach@gozster.test" } } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: unknown) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { abrirFichaEnUrl, cerrarFichaEnUrl, rutaFichaAlumno, scrollListaGuardado } from "@/lib/ficha-en-url";
import { StudioShell } from "@/components/coach/studio-shell";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { Perfil } from "@/types/database.types";

const ALUMNO_ID = "a1297000-0000-4000-8000-000000000001";
const alumno = {
  id: ALUMNO_ID,
  nombre_completo: "Valentina Quiroga",
  email: "valentina@gozster.test",
  rol: "ALUMNO",
  created_at: "2026-01-10T12:00:00Z",
} as Perfil;

/** Ventana mínima: location + history + scrollY, como la ve el helper. */
function ventana(href: string, scrollY = 0) {
  const w = {
    location: new URL(href),
    scrollY,
    history: {
      pushState: (_s: unknown, _t: string, destino: string) => {
        transiciones.pushes.push({ url: destino, tipos: [...transiciones.tipos], dentro: transiciones.dentro });
        w.location = new URL(destino, w.location.origin);
      },
    },
  };
  vi.stubGlobal("window", w);
  return w;
}

describe("GOZS-1297 · helper de la ficha en la URL", () => {
  beforeEach(() => {
    transiciones.pushes = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("abrir: pushState a ?alumno=<id> dentro de startTransition con el tipo `ficha-entra`, conservando ?estado=", () => {
    ventana("http://localhost/studio?estado=al_dia#alumnos-directory", 640);
    abrirFichaEnUrl(ALUMNO_ID);
    expect(transiciones.pushes).toEqual([
      { url: `/studio?estado=al_dia&alumno=${ALUMNO_ID}`, tipos: ["ficha-entra"], dentro: true },
    ]);
    // El scroll de la lista queda guardado para volver al mismo lugar.
    expect(scrollListaGuardado()).toBe(640);
  });

  it("abrir la misma ficha dos veces (la fila dispara dos manejadores) apila una sola entrada", () => {
    ventana("http://localhost/studio");
    abrirFichaEnUrl(ALUMNO_ID);
    abrirFichaEnUrl(ALUMNO_ID);
    expect(transiciones.pushes).toHaveLength(1);
  });

  it("cerrar: pushState sin ?alumno= con el tipo `ficha-sale` y los filtros intactos; sin ficha abierta no hace nada", () => {
    ventana(`http://localhost/studio?estado=nuevos&alumno=${ALUMNO_ID}`);
    cerrarFichaEnUrl();
    cerrarFichaEnUrl();
    expect(transiciones.pushes).toEqual([{ url: "/studio?estado=nuevos", tipos: ["ficha-sale"], dentro: true }]);
  });

  it("rutaFichaAlumno codifica el id para llegar desde otra sección", () => {
    expect(rutaFichaAlumno("a b&c")).toBe("/studio?alumno=a%20b%26c");
  });
});

describe("GOZS-1297 · armazón y vista leen la ficha de la URL", () => {
  beforeEach(() => {
    url.pathname = "/studio";
    url.params = new URLSearchParams();
    useCoachStudioStore.setState({ alumnos: [alumno], planes: [], dias: [], ejerciciosEnRutina: [], contrataciones: [] });
  });

  const enlace = (html: string, nombre: string) =>
    html.match(new RegExp(`<a[^>]*aria-label="${nombre}"[^>]*>`, "g")) ?? [];

  it("con la ficha abierta, la barra lateral y la inferior marcan «Alumnos» (aria-current) y el encabezado muestra Alumnos › nombre", () => {
    url.params = new URLSearchParams(`alumno=${ALUMNO_ID}`);
    const html = renderToStaticMarkup(<StudioShell><div /></StudioShell>);
    const alumnos = enlace(html, "Alumnos");
    const inicio = enlace(html, "Inicio");
    expect(alumnos.length).toBe(2);
    expect(alumnos.every((a) => a.includes('aria-current="page"'))).toBe(true);
    expect(inicio.some((a) => a.includes("aria-current"))).toBe(false);
    const cab = html.slice(html.indexOf('class="s-cab__titulo"'));
    expect(cab).toMatch(/aria-label="Ruta de navegación"[\s\S]*Alumnos[\s\S]*Valentina Quiroga/);
  });

  it("sin ficha en la URL, marca «Inicio» y el título es Inicio", () => {
    const html = renderToStaticMarkup(<StudioShell><div /></StudioShell>);
    expect(enlace(html, "Inicio").every((a) => a.includes('aria-current="page"'))).toBe(true);
    expect(enlace(html, "Alumnos").some((a) => a.includes("aria-current"))).toBe(false);
    expect(html).not.toContain("Valentina Quiroga");
  });

  it("en otra sección, un ?alumno= no marca la ficha", () => {
    url.pathname = "/studio/cobros";
    url.params = new URLSearchParams(`alumno=${ALUMNO_ID}`);
    const html = renderToStaticMarkup(<StudioShell><div /></StudioShell>);
    expect(enlace(html, "Alumnos").some((a) => a.includes("aria-current"))).toBe(false);
    expect(html).not.toContain('aria-label="Ruta de navegación"');
  });

  it("/studio?alumno=<id> cargado directo abre la ficha de ese alumno (no la lista)", () => {
    url.params = new URLSearchParams(`alumno=${ALUMNO_ID}`);
    const html = renderToStaticMarkup(<CoachStudioView />);
    expect(html).toContain('data-testid="student-avatar"');
    expect(html).toContain("Valentina Quiroga");
    expect(html).not.toContain('id="alumnos-directory"');
  });

  it("sin ?alumno= (o con un id que no existe) se ve la lista", () => {
    expect(renderToStaticMarkup(<CoachStudioView />)).not.toContain('data-testid="student-avatar"');
    url.params = new URLSearchParams("alumno=no-existe");
    expect(renderToStaticMarkup(<CoachStudioView />)).not.toContain('data-testid="student-avatar"');
  });
});
