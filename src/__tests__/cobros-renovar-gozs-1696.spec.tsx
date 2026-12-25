import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1696: en Cobros, una cuota vencida tiene un «Renovar» directo en su fila que abre «Registrar
// pago» con el alumno cargado, y el pago se ve en Cobros, Inicio y la ficha.

const FECHA_FIJA = vi.hoisted(() => {
  const fecha = new Date("2026-11-15T12:00:00-03:00");
  vi.useFakeTimers();
  vi.setSystemTime(fecha);
  return fecha;
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCobrosStore.getState()) : mod.useCobrosStore.getState(),
    mod.useCobrosStore,
  );
  return { ...mod, useCobrosStore: hook };
});

import { CobrosPanel, esCobroVencido } from "@/components/coach/cobros-panel";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { IslaAdministrativa } from "@/components/coach/student-detail/islas/isla-administrativa";
import { derivarEstadoPagoAlumno } from "@/lib/alumno-ficha";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import type { Perfil } from "@/types/database.types";
import { useVistaAlumnos, vigilarCambiosDeAlumnos } from "@/store/use-vista-alumnos";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";

const HOY = "2026-11-15";

/** Botón directo de cada fila (`registrar-pago-btn`), con su texto y el alumno de la fila. */
function botonesDeFila(html: string) {
  return [...html.matchAll(/<button[^>]*data-testid="registrar-pago-btn"[^>]*>([\s\S]*?)<\/button>/g)].map((m) => ({
    tag: m[0],
    texto: (m[1] ?? "").replace(/<[^>]+>/g, "").trim(),
  }));
}

function cobroVencido(): CobroItem {
  const vencidos = useCobrosStore.getState().cobros.filter((c) => esCobroVencido(c, HOY));
  expect(vencidos.length).toBeGreaterThan(0);
  return vencidos[0]!;
}

describe("GOZS-1696 · Cobros: «Renovar» directo en cuotas vencidas", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(FECHA_FIJA);
    seedCobrosStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("GIVEN cuotas vencidas en Cobros WHEN el entrenador mira sus filas THEN cada una muestra «Renovar» directo y las pendientes siguen con «Registrar pago»", () => {
    const cobros = useCobrosStore.getState().cobros;
    const vencidos = cobros.filter((c) => esCobroVencido(c, HOY)).length;
    const impagos = cobros.filter((c) => c.estado !== "PAGADO").length;
    expect(vencidos).toBeGreaterThan(0);
    expect(impagos).toBeGreaterThan(vencidos);

    const botones = botonesDeFila(renderToStaticMarkup(<CobrosPanel />));
    const renovar = botones.filter((b) => b.texto === "Renovar");
    expect(renovar).toHaveLength(vencidos);
    for (const b of renovar) {
      expect(b.tag).toContain('data-accion="renovar"');
      expect(b.tag).toMatch(/aria-label="Renovar cuota de [^"]+"/);
      // Acción principal de la fila, no un contorno más.
      expect(b.tag).toContain("s-btn--primario");
    }
    expect(botones.filter((b) => b.texto === "Registrar pago")).toHaveLength(impagos - vencidos);
  });

  it("GIVEN el botón «Renovar» WHEN se pulsa una vez THEN abre «Registrar pago» con el alumno y su cuota cargados", () => {
    const item = cobroVencido();
    const ui = render(<CobrosPanel />);
    const boton = ui
      .getAllByTestId("registrar-pago-btn")
      .find((b) => b.getAttribute("aria-label") === `Renovar cuota de ${item.alumnoNombre}`);
    expect(boton).toBeDefined();
    expect(ui.queryByTestId("pago-alumno-resumen")).toBeNull();

    fireEvent.click(boton!);

    const resumen = ui.getByTestId("pago-alumno-resumen");
    expect(resumen.textContent).toContain(item.alumnoNombre);
    expect(resumen.textContent).toContain(item.servicioNombre);
    expect((ui.getByTestId("input-pago-monto") as HTMLInputElement).value).toBe(String(item.monto));
  });

  it("GIVEN el pago confirmado THEN la fila deja de estar vencida en Cobros, Inicio relee el directorio y la ficha lo muestra al día", async () => {
    const item = cobroVencido();
    // El layout de Studio engancha la vigilancia al recibir sus datos (en cualquier sección).
    vigilarCambiosDeAlumnos();
    const versionAntes = useVistaAlumnos.getState().version;

    await useCobrosStore.getState().registrarPago({
      contratacionId: item.contratacionId,
      cobroId: item.id,
      monto: item.monto,
      medioPago: "EFECTIVO",
    });
    const pagado = useCobrosStore.getState().cobros.find((c) => c.id === item.id)!;
    expect(pagado.estado).toBe("PAGADO");

    // Cobros: la fila pasa a «Pagado» y ya no ofrece «Renovar».
    const cobros = renderToStaticMarkup(<CobrosPanel />);
    expect(botonesDeFila(cobros).some((b) => b.tag.includes(`Renovar cuota de ${item.alumnoNombre}`))).toBe(false);

    // Inicio (GOZS-1693: muestra la cuota del servidor): el pago da por viejo el directorio, así que
    // al volver se relee `vista_alumnos`, que ya trae al alumno al día (registrar_pago corre la vigencia).
    expect(useVistaAlumnos.getState().version).toBeGreaterThan(versionAntes);
    const alumno = (cuota: string) =>
      ({
        id: item.alumnoId,
        nombre_completo: item.alumnoNombre,
        email: item.alumnoEmail,
        rol: "ALUMNO",
        estado_membresia: null,
        fecha_vencimiento_cuota: null,
        profesor_asignado_id: null,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        cuota,
      }) as unknown as Perfil;
    const badgeInicio = (cuota: string) => {
      const dataset: LiveSupabaseDataset = { alumnos: [alumno(cuota)], planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [] };
      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);
      return (html.split('data-testid="columna-cuota-actividad"><div')[1] ?? "").match(/role="status"><span>([^<]+)<\/span>/)?.[1];
    };
    expect(badgeInicio("VENCIDA")).toBe("Vencida");
    expect(badgeInicio("AL_DIA")).toBe("Al día");

    // Ficha: el estado de pago sale del mismo cobro del store y la isla Membresía lo dibuja pagado.
    const estado = derivarEstadoPagoAlumno({ cobroItem: pagado });
    expect(estado).toMatchObject({ estado: "PAGADO", etiquetaDetalle: "Al día" });
    const ficha = renderToStaticMarkup(
      <IslaAdministrativa isCollapsed={false} onToggleCollapse={() => {}} planActivo={pagado.servicioNombre} estadoCobro={estado.estado} />,
    );
    expect(ficha.match(/data-testid="badge-estado-cobro"[^>]*><span>([^<]+)</)?.[1]).toBe("Al día");
    expect(ficha).not.toContain("Cuota vencida");
  });
});
