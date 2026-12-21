import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1705: sparring de alumnos de Boxeo. En Athlete, cada clase de Boxeo del historial permite
// registrar y editar rounds + sensación (1..5); las demás clases no muestran la opción. En Studio,
// la ficha muestra los sparrings del alumno en solo lectura.

const ALUMNO = "00000000-0000-4000-8000-000000170511";
const RESERVA_BOX = "00000000-0000-4000-8000-000000170531";
const RESERVA_FUN = "00000000-0000-4000-8000-000000170532";

const mocks = vi.hoisted(() => ({
  listar: vi.fn(),
  guardar: vi.fn(),
}));

vi.mock("@/lib/sparring", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/sparring")>();
  return { ...real, listarSparringsAlumno: mocks.listar, guardarSparring: mocks.guardar };
});
vi.mock("@/lib/identidad-alumno", () => ({
  obtenerIdentidadAlumno: vi.fn(async () => ({ userId: ALUMNO, error: null })),
}));
vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => ({ auth: {} }),
  obtenerSupabase: async () => ({ auth: {} }),
}));

import { fireEvent, render, type RenderResult } from "@/test-utils/no-demo-literals";
import { HistorialClases } from "@/components/athlete/historial-clases";
import { SparringAlumnoPanel } from "@/components/coach/sparring-alumno-panel";
import { useSparringStore } from "@/store/use-sparring-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import type { AsistenciaClaseItem } from "@/lib/clases";

const BOX: AsistenciaClaseItem = {
  reserva_id: RESERVA_BOX,
  clase_id: "c-box",
  actividad: "BOXEO",
  inicio: "2026-12-20T21:00:00.000Z",
  sensacion: null,
  nota: null,
};
const FUNCIONAL: AsistenciaClaseItem = {
  reserva_id: RESERVA_FUN,
  clase_id: "c-fun",
  actividad: "FUNCIONAL",
  inicio: "2026-12-19T21:00:00.000Z",
  sensacion: null,
  nota: null,
};

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

async function montar(asistencias: AsistenciaClaseItem[]): Promise<RenderResult> {
  const r = render(<HistorialClases asistencias={asistencias} />);
  await flush();
  return r;
}

async function cargar(r: RenderResult, rounds: string, sensacion: number | null) {
  fireEvent.change(r.getByTestId("sparring-rounds"), { target: { value: rounds } });
  if (sensacion !== null) fireEvent.click(r.getByTestId(`sparring-sensacion-${sensacion}`));
  fireEvent.click(r.getByTestId("sparring-guardar"));
  await flush();
}

beforeEach(() => {
  mocks.listar.mockReset().mockResolvedValue([]);
  mocks.guardar.mockReset().mockResolvedValue(undefined);
  useSparringStore.getState().reset();
  useOfflineQueueStore.setState({ isOnline: true, pendingEvents: [] });
});

afterEach(() => {
  useOfflineQueueStore.setState({ pendingEvents: [] });
});

describe("GOZS-1705 Athlete: sparring en el historial de clases", () => {
  it("GIVEN un alumno sin clases de Boxeo THEN no ve la opción ni se piden sparrings", async () => {
    const r = await montar([FUNCIONAL]);
    expect(r.getAllByTestId("historial-clase-item")).toHaveLength(1);
    expect(r.queryByTestId("sparring-resumen")).toBeNull();
    expect(r.queryByTestId("sparring-registrar")).toBeNull();
    expect(mocks.listar).not.toHaveBeenCalled();
  });

  it("GIVEN clases de Boxeo y de Funcional THEN la opción aparece solo en la de Boxeo", async () => {
    const r = await montar([BOX, FUNCIONAL]);
    expect(r.getAllByTestId("historial-clase-item")).toHaveLength(2);
    expect(r.getAllByTestId("sparring-registrar")).toHaveLength(1);
    expect(mocks.listar).toHaveBeenCalledWith(ALUMNO);
  });

  it("WHEN registra rounds y sensación THEN se guarda con la fecha de la clase y lo ve en su historial", async () => {
    const r = await montar([BOX]);
    fireEvent.click(r.getByTestId("sparring-registrar"));
    await cargar(r, "6", 4);

    expect(mocks.guardar).toHaveBeenCalledWith({
      reservaId: RESERVA_BOX,
      alumnoId: ALUMNO,
      fecha: BOX.inicio,
      rounds: 6,
      sensacion: 4,
    });
    expect(r.queryByTestId("sparring-form")).toBeNull();
    expect(r.getByTestId("sparring-valor").textContent).toContain("6 rounds · Bien (4/5)");
    expect(r.getByTestId("sparring-editar")).toBeTruthy();
  });

  it("GIVEN rounds vacíos o sin sensación THEN no guarda y avisa (vacío no es 0)", async () => {
    const r = await montar([BOX]);
    fireEvent.click(r.getByTestId("sparring-registrar"));
    await cargar(r, "", 3);
    expect(r.getByTestId("sparring-error").textContent).toContain("Indicá cuántos rounds");

    await cargar(r, "31", 3);
    expect(r.getByTestId("sparring-error").textContent).toContain("de 1 a 30");

    useSparringStore.getState().reset();
    const r2 = await montar([BOX]);
    fireEvent.click(r2.getByTestId("sparring-registrar"));
    await cargar(r2, "5", null);
    expect(r2.getByTestId("sparring-error").textContent).toContain("cómo te sentiste");
    expect(mocks.guardar).not.toHaveBeenCalled();
  });

  it("GIVEN un sparring guardado WHEN lo edita THEN el formulario arranca con sus valores y guarda el cambio", async () => {
    mocks.listar.mockResolvedValue([{ reserva_id: RESERVA_BOX, fecha: BOX.inicio, rounds: 5, sensacion: 2 }]);
    const r = await montar([BOX]);
    expect(r.getByTestId("sparring-valor").textContent).toContain("5 rounds · Mal (2/5)");

    fireEvent.click(r.getByTestId("sparring-editar"));
    expect((r.getByTestId("sparring-rounds") as HTMLInputElement).value).toBe("5");
    expect(r.getByTestId("sparring-sensacion-2").getAttribute("aria-checked")).toBe("true");

    await cargar(r, "8", 5);
    expect(mocks.guardar).toHaveBeenCalledWith(expect.objectContaining({ reservaId: RESERVA_BOX, rounds: 8, sensacion: 5 }));
    expect(r.getByTestId("sparring-valor").textContent).toContain("8 rounds · Muy bien (5/5)");
  });

  it("GIVEN sin señal WHEN registra THEN queda en la cola offline y se ve igual en el historial", async () => {
    useOfflineQueueStore.setState({ isOnline: false });
    const r = await montar([BOX]);
    fireEvent.click(r.getByTestId("sparring-registrar"));
    await cargar(r, "3", 3);

    expect(mocks.guardar).not.toHaveBeenCalled();
    const eventos = useOfflineQueueStore.getState().pendingEvents.filter((e) => e.action === "SPARRING_BOX");
    expect(eventos).toHaveLength(1);
    expect(eventos[0]!.payload).toEqual({ reservaId: RESERVA_BOX, alumnoId: ALUMNO, fecha: BOX.inicio, rounds: 3, sensacion: 3 });
    expect(r.getByTestId("sparring-valor").textContent).toContain("3 rounds · Normal (3/5)");
  });

  it("GIVEN un rechazo permanente (RLS) THEN revierte y muestra el error", async () => {
    mocks.guardar.mockRejectedValue({ code: "42501", message: "rls" });
    const r = await montar([BOX]);
    fireEvent.click(r.getByTestId("sparring-registrar"));
    await cargar(r, "4", 4);
    expect(r.getByTestId("sparring-error").textContent).toContain("No pudimos guardar tu sparring");
    expect(useSparringStore.getState().porReserva[RESERVA_BOX]).toBeUndefined();
  });
});

describe("GOZS-1705 Studio: sparrings en la ficha del alumno (solo lectura)", () => {
  it("GIVEN sparrings registrados THEN el entrenador los ve sin acciones de edición", async () => {
    mocks.listar.mockResolvedValue([
      { reserva_id: "r2", fecha: "2026-12-20T21:00:00.000Z", rounds: 6, sensacion: 4 },
      { reserva_id: "r1", fecha: "2026-12-18T21:00:00.000Z", rounds: 1, sensacion: 1 },
    ]);
    const r = render(<SparringAlumnoPanel alumnoId={ALUMNO} tieneBoxeo />);
    await flush();

    expect(mocks.listar).toHaveBeenCalledWith(ALUMNO);
    const filas = r.getAllByTestId("sparring-alumno-fila");
    expect(filas).toHaveLength(2);
    expect(filas[0]!.textContent).toContain("6 rounds · Bien (4/5)");
    expect(filas[1]!.textContent).toContain("1 round · Muy mal (1/5)");
    expect(r.getByTestId("sparring-alumno-panel").textContent).not.toContain("Editar");
    expect(r.queryAllByRole("button")).toHaveLength(0);
  });

  it("GIVEN alumno de Boxeo sin registros THEN muestra el estado vacío", async () => {
    const r = render(<SparringAlumnoPanel alumnoId={ALUMNO} tieneBoxeo />);
    await flush();
    expect(r.getByTestId("sparring-alumno-panel").textContent).toContain("Todavía no registró sparrings");
  });

  it("GIVEN alumno sin Boxeo THEN no muestra el panel ni consulta sparrings", async () => {
    const r = render(<SparringAlumnoPanel alumnoId={ALUMNO} tieneBoxeo={false} />);
    await flush();
    expect(r.queryByTestId("sparring-alumno-panel")).toBeNull();
    expect(mocks.listar).not.toHaveBeenCalled();
  });
});
