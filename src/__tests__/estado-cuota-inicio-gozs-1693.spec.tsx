import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import type { EstadoAlumno, LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Cobro, Perfil } from "@/types/database.types";

// GOZS-1693: con `cuota` de servidor, Inicio muestra solo esa. Antes, un "Sin plan" / "En pausa" del
// servidor se dibujaba "Vencida", y tras el hover (lote parcial de v_estado_alumno) o Cobros (cobros
// PAGADO en el store) un alumno al día pasaba a "Sin plan".

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const ANA = "16930000-0000-4000-8000-000000000001";
const BETO = "16930000-0000-4000-8000-000000000002";
const CARLA = "16930000-0000-4000-8000-000000000003";
const DANI = "16930000-0000-4000-8000-000000000004";

function alumno(id: string, nombre: string, cuota: string): Perfil {
  // Sin datos legados de cuota en el perfil: el estado sale de la proyección del servidor.
  return {
    id,
    nombre_completo: nombre,
    email: `${id.slice(-4)}@ejemplo.test`,
    rol: "ALUMNO",
    estado_membresia: null,
    fecha_vencimiento_cuota: null,
    profesor_asignado_id: null,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    cuota,
  } as unknown as Perfil;
}

const fila = (alumno_id: string, estado: EstadoAlumno["estado"], al_dia = false) =>
  ({ alumno_id, estado, al_dia, fecha_vencimiento: "2027-01-16", cobros_vencidos: 0 }) as EstadoAlumno;

const cobro = (alumno_id: string, estado: string, fecha_vencimiento: string) =>
  ({ id: `k-${alumno_id}`, contratacion_id: `c-${alumno_id}`, alumno_id, monto: 1000, estado, fecha_vencimiento }) as unknown as Cobro;

function renderInicio(extra: Partial<LiveSupabaseDataset> = {}): Record<string, string> {
  const dataset: LiveSupabaseDataset = {
    alumnos: [
      alumno(ANA, "Ana Aldía", "AL_DIA"),
      alumno(BETO, "Beto Sinplan", "SIN_PLAN"),
      alumno(CARLA, "Carla Vencida", "VENCIDA"),
      alumno(DANI, "Dani Pausa", "EN_PAUSA"),
    ],
    planes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejercicios: [],
    ...extra,
  };
  const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);
  // Primer badge de cada celda de la columna Cuota, en el orden del directorio (alfabético).
  const badges = html
    .split('data-testid="columna-cuota-actividad"><div')
    .slice(1)
    .map((celda) => celda.match(/role="status"><span>([^<]+)<\/span>/)?.[1] ?? "");
  return Object.fromEntries(["Ana Aldía", "Beto Sinplan", "Carla Vencida", "Dani Pausa"].map((n, i) => [n, badges[i] ?? ""]));
}

const ESPERADO = { "Ana Aldía": "Al día", "Beto Sinplan": "Sin plan", "Carla Vencida": "Vencida", "Dani Pausa": "En pausa" };

describe("GOZS-1693 · Inicio muestra la cuota del servidor", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  it("GIVEN solo la cuota del servidor WHEN se abre Inicio THEN cada alumno muestra su estado desde el primer render", () => {
    expect(renderInicio()).toEqual(ESPERADO);
  });

  it("GIVEN un hover que trajo v_estado_alumno de otro alumno y cobros PAGADO de Cobros WHEN se re-renderiza THEN nada cambia (al día no pasa a 'Sin plan')", () => {
    expect(
      renderInicio({
        estadosAlumno: [fila(CARLA, "VENCIDA")],
        cobros: [cobro(ANA, "PAGADO", "2026-12-16"), cobro(DANI, "PAGADO", "2026-12-16")],
      }),
    ).toEqual(ESPERADO);
  });

  it("GIVEN el lote completo de v_estado_alumno WHEN se re-renderiza THEN coincide con la cuota del servidor", () => {
    expect(
      renderInicio({
        estadosAlumno: [fila(ANA, "POR_VENCER", true), fila(BETO, "SIN_CONTRATACION"), fila(CARLA, "VENCIDA"), fila(DANI, "EN_PAUSA")],
      }),
    ).toEqual(ESPERADO);
  });
});
