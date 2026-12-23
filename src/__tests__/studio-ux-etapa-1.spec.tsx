import * as React from "react";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, prefetch: _p, children, ...rest }: { href: string; prefetch?: boolean; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

const guardado = vi.hoisted(() => ({ insertar: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => {
  const cliente = { from: () => ({ insert: guardado.insertar }), auth: { getUser: async () => ({ data: { user: null } }) } };
  return { supabase: cliente, createClient: () => cliente };
});

import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { HojaBuscarStudio } from "@/components/coach/studio-shell-buscar";
import { HojaMasStudio } from "@/components/coach/studio-shell-mas";
import { ConfirmarBorrarDia } from "@/components/coach/routine-builder/confirmar-borrar-dia";
import { EjerciciosLibraryTab } from "@/components/coach/ejercicios-library-tab";
import StudioMetricasPage from "@/app/(coach)/studio/metricas/page";
import { tituloPestanaStudio, tituloSeccionStudio } from "@/lib/secciones-studio";
import type { Perfil } from "@/types/database.types";

const RAIZ = path.resolve(__dirname, "../..");
const STUDIO = path.join(RAIZ, "src/app/(coach)/studio");

function archivos(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const ruta = path.join(dir, e.name);
    return e.isDirectory() ? archivos(ruta) : /\.tsx?$/.test(e.name) ? [ruta] : [];
  });
}

afterEach(() => vi.restoreAllMocks());

describe("Etapa 1 · nombre de sección en la barra y en la pestaña", () => {
  it("toda ruta de /studio con página tiene su título, y la página lo exporta", () => {
    const rutas = archivos(STUDIO)
      .filter((f) => path.basename(f) === "page.tsx")
      .map((f) => ({ f, ruta: `/studio/${path.relative(STUDIO, path.dirname(f))}`.replace(/\/$/, "") }));
    // `/studio/metricas` solo redirige: no tiene pantalla propia.
    const conPantalla = rutas.filter((r) => r.ruta !== "/studio/metricas");
    for (const { ruta } of conPantalla) expect(tituloSeccionStudio(ruta), ruta).not.toBe("Studio");
    for (const { f } of conPantalla) expect(fs.readFileSync(f, "utf8"), f).toMatch(/export (const metadata|\{[^}]*\bmetadata\b)/);
  });

  it("Historial de cambios deja de decir «Studio» y Métricas tiene una sola ruta", () => {
    expect(tituloSeccionStudio("/studio/auditoria")).toBe("Historial de cambios");
    expect(tituloSeccionStudio("/studio/dashboard")).toBe("Métricas");
    expect(() => StudioMetricasPage()).toThrow(expect.objectContaining({ digest: expect.stringContaining("/studio/dashboard") }));
    expect(tituloPestanaStudio("/studio/cobros")).toBe("Cobros | Coach Studio GOZSter");
    expect(tituloSeccionStudio("/studio/otra")).toBe("Studio");
  });
});

describe("Etapa 1 · sin ventanas nativas del navegador en Studio", () => {
  it("no queda window.confirm, alert ni prompt", () => {
    const nativas = /(?<![.\w])(?:window\.)?(?:confirm|alert|prompt)\(/;
    const conNativas = [...archivos(path.join(RAIZ, "src/components/coach")), ...archivos(STUDIO)].filter((f) =>
      nativas.test(fs.readFileSync(f, "utf8")),
    );
    expect(conNativas.map((f) => path.relative(RAIZ, f))).toEqual([]);
  });
});

describe("Etapa 1 · hojas del celular", () => {
  it("«Más» tiene nombre accesible e incluye Ejercicios", () => {
    const vista = render(<HojaMasStudio open onOpenChange={() => {}} pathname="/studio/ejercicios" onAltaAlumno={() => {}} />);
    expect(vista.getByRole("dialog").getAttribute("aria-labelledby")).toBe("studio-mas-titulo");
    const enlace = vista.getByTestId("mas-ejercicios-link");
    expect(enlace.getAttribute("href")).toBe("/studio/ejercicios");
    expect(enlace.getAttribute("aria-current")).toBe("page");
    vista.unmount();
  });

  it("el buscador lista los resultados, elige uno y avisa si no hay ninguno", () => {
    const ana = { id: "a1", nombre_completo: "Ana Paz", email: "ana@x.test" } as Perfil;
    const onElegir = vi.fn();
    const props = { open: true, onOpenChange: () => {}, onConsulta: () => {}, onElegir };
    const con = render(<HojaBuscarStudio {...props} consulta="ana" resultados={[ana]} />);
    fireEvent.click(con.getByTestId("mobile-search-result-a1"));
    expect(onElegir).toHaveBeenCalledWith(ana);
    expect(con.queryByTestId("mobile-search-empty")).toBeNull();
    con.unmount();

    const sin = render(<HojaBuscarStudio {...props} consulta="zzz" resultados={[]} />);
    expect(sin.getByTestId("mobile-search-empty").textContent).toContain("No encontramos alumnos");
    sin.unmount();
  });
});

describe("Etapa 1 · borrar un día del constructor", () => {
  it("pregunta con el nombre del día, y solo borra al confirmar", () => {
    const onCancelar = vi.fn();
    const onConfirmar = vi.fn();
    const vista = render(
      <ConfirmarBorrarDia dia={{ nombre: "Día 1", ejercicios: [1, 2] }} onCancelar={onCancelar} onConfirmar={onConfirmar} />,
    );
    const ventana = vista.getByRole("alertdialog");
    expect(ventana.textContent).toContain("¿Borrar «Día 1»?");
    expect(ventana.textContent).toContain("sus 2 ejercicios");
    fireEvent.click(vista.getByTestId("constructor-borrar-dia-cancelar"));
    expect(onCancelar).toHaveBeenCalledTimes(1);
    expect(onConfirmar).not.toHaveBeenCalled();
    fireEvent.click(vista.getByTestId("constructor-borrar-dia-confirmar"));
    expect(onConfirmar).toHaveBeenCalledTimes(1);
    vista.unmount();
  });
});

describe("Etapa 1 · guardar un ejercicio una sola vez", () => {
  it("dos clics mientras guarda hacen un solo pedido, y el clic no dispara además el envío", async () => {
    let terminar: (v: { error: null }) => void = () => {};
    guardado.insertar.mockImplementation(() => new Promise((ok) => (terminar = ok)));
    const onCreated = vi.fn();
    const vista = render(<EjerciciosLibraryTab ejercicios={[]} ejerciciosEnRutina={[]} onEjercicioCreated={onCreated} />);
    fireEvent.click(vista.getByTestId("btn-nuevo-ejercicio"));
    fireEvent.change(vista.getByTestId("input-ejercicio-nombre"), { target: { value: "Remo" } });
    const preventDefault = vi.fn();
    fireEvent.click(vista.getByTestId("btn-guardar-ejercicio"), { preventDefault });
    expect(preventDefault).toHaveBeenCalled();
    fireEvent.click(vista.getByTestId("btn-guardar-ejercicio"));
    await vi.waitFor(() => expect(guardado.insertar).toHaveBeenCalledTimes(1));
    terminar({ error: null });
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(guardado.insertar).toHaveBeenCalledTimes(1);
    vista.unmount();
  });
});
