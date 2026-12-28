import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { formatearFechaSaludo } from "@/components/coach/coach-studio-view";
import { fetchHistorialCargasAlumno } from "@/services/historial-cargas-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { loadHistorialCargasAlumno } from "@/store/acciones-rutina-studio";
import { useCobrosStore } from "@/store/use-cobros-store";
import { useChatStore } from "@/store/use-chat-store";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { Database, Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

const ALUMNO_ID = "7d1f3c2a-1b2c-4d5e-8f90-1a2b3c4d5e6f";
const SESION_ID = "8e2f4d3b-2c3d-4e5f-9a01-2b3c4d5e6f70";
const EJ_ID = "9f3a5e4c-3d4e-4f60-8b12-3c4d5e6f7081";

const filaSesion = {
  id: SESION_ID,
  alumno_id: ALUMNO_ID,
  dia_id: null,
  fecha: "2026-12-03T20:30:00Z",
  estado: "COMPLETADA",
  duracion_minutos: 40,
  volumen_total_kg: 2915,
};
const serie = (n: number, peso: number, reps: number) => ({
  id: `serie-${n}`,
  sesion_id: SESION_ID,
  ejercicio_id: EJ_ID,
  numero_serie: n,
  peso_kg: peso,
  reps_hechas: reps,
  rpe_real: 8,
  completada: true,
  set_type: "NORMAL",
  ejercicios: { nombre: "Sentadilla" },
});

/** Cliente mínimo que imita la cadena PostgREST from().select().eq().order().limit(). */
function clienteFalso(respuesta: { data: unknown; error: unknown }) {
  const llamadas: Record<string, unknown[]> = {};
  const builder = {
    select: (...a: unknown[]) => ((llamadas.select = a), builder),
    eq: (...a: unknown[]) => ((llamadas.eq = a), builder),
    order: (...a: unknown[]) => ((llamadas.order = a), builder),
    limit: async (...a: unknown[]) => ((llamadas.limit = a), respuesta),
  };
  const client = { from: (t: string) => ((llamadas.from = [t]), builder) };
  return { client: client as unknown as SupabaseClient<Database>, llamadas };
}

describe("GOZS-1095 B1: historial real de la ficha del Coach", () => {
  it("fetchHistorialCargasAlumno arma sesión + 4 series con nombre de ejercicio, ordenadas", async () => {
    const { client, llamadas } = clienteFalso({
      data: [{ ...filaSesion, registro_series: [serie(3, 120, 5), serie(1, 100, 5), serie(4, 125, 3), serie(2, 110, 5)] }],
      error: null,
    });
    const historial = await fetchHistorialCargasAlumno(ALUMNO_ID, client);
    expect(llamadas.from).toEqual(["registro_sesiones"]);
    expect(llamadas.eq).toEqual(["alumno_id", ALUMNO_ID]);
    expect(historial).toHaveLength(1);
    expect(historial![0]!.sesion.id).toBe(SESION_ID);
    expect(historial![0]!.series.map((s) => s.numero_serie)).toEqual([1, 2, 3, 4]);
    expect(historial![0]!.series.every((s) => s.ejercicioNombre === "Sentadilla")).toBe(true);
    expect(historial![0]!.series[0]).not.toHaveProperty("ejercicios");
  });

  it("devuelve null ante error de lectura (el llamador conserva lo cacheado)", async () => {
    const { client } = clienteFalso({ data: null, error: { message: "boom" } });
    expect(await fetchHistorialCargasAlumno(ALUMNO_ID, client)).toBeNull();
  });

  it("la ficha renderiza 1 sesión y 1RM estimado con el historial cargado (nunca '0 en total')", () => {
    const historial: HistoricalLoadEntry[] = [
      {
        sesion: filaSesion as unknown as HistoricalLoadEntry["sesion"],
        series: [serie(1, 100, 5), serie(2, 110, 5), serie(3, 120, 5), serie(4, 125, 3)].map(
          ({ ejercicios, ...s }) => ({ ...s, ejercicioNombre: ejercicios.nombre }),
        ) as unknown as HistoricalLoadEntry["series"],
      },
    ];
    const html = renderToStaticMarkup(<StudentDetail {...propsBase()} historialCargas={historial} />);
    expect(html).toContain("1 en total");
    expect(html).not.toContain("0 en total");
    expect(html).toContain("1RM estimado: ");
    expect(html).not.toContain("Sin series registradas");
  });
});

function propsBase(): StudentDetailProps {
  const alumno: Perfil = {
    ...MOCK_ALUMNOS[0]!,
    id: ALUMNO_ID,
    nombre_completo: "Alumna Dogfood",
    estado_membresia: "ACTIVA",
    rol: "ALUMNO",
    fecha_baja: null,
  };
  return {
    alumno,
    activeTab: "rutina_actual",
    onTabChange: vi.fn(),
    onBack: vi.fn(),
    rutinaActiva: null,
    historialPlanes: [],
    dias: [],
    ejerciciosEnRutina: [],
    ejerciciosCatalogo: [],
    onOpenHistoricalLoads: vi.fn(),
    onClonarUltimaRutina: vi.fn().mockResolvedValue(null),
    isOffline: false,
    onOpenChat: vi.fn(),
    contratacion: null,
  };
}

describe("GOZS-1095 B2: membresía sin cobro/contratación real", () => {
  beforeEach(() => {
    useChatStore.getState().resetToDefaults();
    useCobrosStore.setState({ cobros: [] });
    useCoachStudioStore.setState({ contrataciones: [], isLiveDatabase: true });
  });

  it("alumno 'Sin plan' (perfil ACTIVA, sin contratación ni cobro) no muestra 'Al día' ni 'Pagado'", () => {
    const html = renderToStaticMarkup(<StudentDetail {...propsBase()} />);
    const header = html.substring(
      html.indexOf('data-testid="student-detail-header"'),
      html.indexOf('data-testid="student-detail-modular-canvas"'),
    );
    expect(header).toContain('data-testid="badge-sin-plan"');
    expect(header).not.toContain("Al día");
    expect(html).not.toMatch(/Pagó\s*•\s*Al día/);
    expect(html).not.toMatch(/>Pagada(?: · vence[^<]*)?</);
  });
});

describe("GOZS-1095 A2: saludo de fecha determinista entre SSR (UTC) y navegador (AR)", () => {
  it("a las 01:00 UTC del 4/12 sigue siendo jueves 3 de diciembre en el gimnasio", () => {
    expect(formatearFechaSaludo(new Date("2026-12-04T01:00:00Z"))).toBe("Jueves 3 de diciembre");
  });

  it("al mediodía coincide con el día calendario", () => {
    expect(formatearFechaSaludo(new Date("2026-12-04T15:00:00Z"))).toBe("Viernes 4 de diciembre");
  });
});

describe("GOZS-1095 B1: store hidrata historialCargas del alumno seleccionado", () => {
  it("loadHistorialCargasAlumno no consulta fuera de modo en vivo", async () => {
    useCoachStudioStore.setState({ isLiveDatabase: false, historialCargas: {} });
    await loadHistorialCargasAlumno(ALUMNO_ID);
    expect(useCoachStudioStore.getState().historialCargas[ALUMNO_ID]).toBeUndefined();
  });
});
