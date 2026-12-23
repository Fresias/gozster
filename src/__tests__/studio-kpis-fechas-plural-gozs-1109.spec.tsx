import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/studio",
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

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      typeof sel === "function" ? sel(mod.useCoachStudioStore.getState()) : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import {
  diasCalendarioAr,
  etiquetaRecenciaEntrenoAr,
  fechaCivilAr,
  mesCortoAr,
  tiempoRelativoAr,
} from "@/lib/fechas-ar";
import { BusinessKpiStrip } from "@/components/coach/business-kpi-strip";
import { ParaRevisarHoy, tiempoRelativo } from "@/components/coach/para-revisar-hoy";
import { RetentionKpiCards } from "@/components/coach/retention-kpi-cards";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Perfil } from "@/types/database.types";

describe("GOZS-1109 (B-3): helpers de fecha relativa en America/Argentina/Buenos_Aires", () => {
  it("calcula mes corto, días de atraso y recencia de entreno para 04/12/2026 08:00 ART", () => {
    // Viernes 04/12/2026 08:00 ART = 11:00 UTC
    const ahora = new Date("2026-12-04T11:00:00Z");

    expect(fechaCivilAr(ahora)).toBe("2026-12-04");
    expect(mesCortoAr(ahora)).toBe("dic");

    // Cuota vencida el 03/12/2026 -> 1 día calendario (nunca 0 / hoy)
    expect(diasCalendarioAr("2026-12-03", ahora)).toBe(1);
    expect(tiempoRelativoAr("2026-12-03", ahora)).toBe("Ayer");

    // Sesión del 03/12/2026 a las 20:00 ART (23:00 UTC) -> solo pasaron 12h pero fue "Ayer"
    expect(etiquetaRecenciaEntrenoAr("2026-12-03T23:00:00Z", ahora)).toEqual({
      dias: 1,
      texto: "Ayer",
    });

    // Sesión del 04/12/2026 a las 07:30 ART (10:30 UTC) -> "Hoy"
    expect(etiquetaRecenciaEntrenoAr("2026-12-04T10:30:00Z", ahora)).toEqual({
      dias: 0,
      texto: "Hoy",
    });
  });

  it("maneja correctamente la franja nocturna 21:00–23:59 ART (ya día siguiente en UTC) con paridad UTC === ART", () => {
    const prevTz = process.env.TZ;
    try {
      const evaluar = (tz: string) => {
        process.env.TZ = tz;
        // 30/11/2026 22:30 ART = 01/12/2026 01:30 UTC (cruce de mes)
        const finNovNocturno = new Date("2026-12-01T01:30:00Z");
        // 03/12/2026 21:15 ART = 04/12/2026 00:15 UTC
        const nocheInicio = new Date("2026-12-04T00:15:00Z");
        // 03/12/2026 23:55 ART = 04/12/2026 02:55 UTC
        const nocheFin = new Date("2026-12-04T02:55:00Z");

        return {
          mesFinNov: mesCortoAr(finNovNocturno),
          mesDicNoche: mesCortoAr(nocheFin),
          cuotaHoy2115: diasCalendarioAr("2026-12-03", nocheInicio),
          cuotaAyer2355: diasCalendarioAr("2026-12-02", nocheFin),
          entrenoHoyNocturno: etiquetaRecenciaEntrenoAr("2026-12-04T00:15:00Z", nocheFin),
          entrenoAyerNocturno: etiquetaRecenciaEntrenoAr("2026-12-03T02:30:00Z", nocheFin),
          relativoNocturno: tiempoRelativo("2026-12-04T00:15:00Z", nocheFin),
        };
      };

      const enUtc = evaluar("UTC");
      const enAr = evaluar("America/Argentina/Buenos_Aires");

      expect(enUtc).toEqual(enAr);
      expect(enUtc.mesFinNov).toBe("nov");
      expect(enUtc.mesDicNoche).toBe("dic");
      expect(enUtc.cuotaHoy2115).toBe(0);
      expect(enUtc.cuotaAyer2355).toBe(1);
      expect(enUtc.entrenoHoyNocturno).toEqual({ dias: 0, texto: "Hoy" });
      expect(enUtc.entrenoAyerNocturno).toEqual({ dias: 1, texto: "Ayer" });
      expect(enUtc.relativoNocturno).toBe("Hoy, 21:15");
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });
});

describe("GOZS-1109 (B-1 + B-2 + B-3 + Pluralización): coherencia en /studio, /studio/cobros y /studio/dashboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Viernes 04/12/2026 08:00 ART = 11:00 UTC
    vi.setSystemTime(new Date("2026-12-04T11:00:00Z"));
    useCobrosStore.setState({
      cobros: [],
      planes: [],
      pagosHistorial: [],
      isLiveMode: false,
      filtroEstado: "TODOS",
      busqueda: "",
      cargando: false,
      error: null,
      aviso: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("B-3: BusinessKpiStrip muestra 'dic' en diciembre ART (nunca 'nov' hardcodeado) y 'nov' el 30/11 22:30 ART", () => {
    const kpis: KpisNegocio = crearKpisNegocioVacios("ENTRENADOR");
    const htmlDic = renderToStaticMarkup(
      <BusinessKpiStrip kpis={kpis} periodo="mes" rol="ENTRENADOR" alumnosAlDia={1} totalAlumnos={4} />,
    );
    expect(htmlDic).toContain(">dic<");
    expect(htmlDic).not.toContain(">nov<");
    expect(htmlDic).toContain("1 de 4");

    // 30/11/2026 22:30 ART (ya es 01/12 UTC) -> debe mostrar "nov"
    vi.setSystemTime(new Date("2026-12-01T01:30:00Z"));
    const htmlNov = renderToStaticMarkup(
      <BusinessKpiStrip kpis={kpis} periodo="mes" rol="ENTRENADOR" />,
    );
    expect(htmlNov).toContain(">nov<");
  });

  it("B-3: ParaRevisarHoy muestra 'Cuota vencida hace 1 día' y 'Ayer' para vencimiento 03/12 el 04/12 08:00 ART", () => {
    const cuotaVencidaAyer: CobroItem = {
      id: "c-venc-ayer",
      contratacionId: "cont-venc-ayer",
      alumnoId: "alu-venc",
      alumnoNombre: "Alumno Vencida",
      alumnoEmail: "venc@test.local",
      alumnoTelefono: null,
      servicioNombre: "Funcional",
      actividad: "FUNCIONAL",
      diaVencimiento: 3,
      monto: 50000,
      fechaVencimiento: "2026-12-03",
      estado: "VENCIDO",
    };

    const html = renderToStaticMarkup(
      <ParaRevisarHoy molestias={[]} cuotasVencidas={[cuotaVencidaAyer]} isLiveMode={true} />,
    );

    expect(html).toContain("Cuota vencida hace 1 día");
    expect(html).toContain(">Ayer<");
    expect(html).not.toContain("Cuota vencida hoy");
  });

  it("B-3: CoachStudioView directorio muestra 'Último entreno: Ayer' para sesión del 03/12 20:00 ART vista el 04/12 08:00 ART", () => {
    const alumnoAyer: Perfil = {
      ...MOCK_ALUMNOS[0]!,
      id: "alu-ayer-1109",
      nombre_completo: "Atleta Ayer",
      email: "ayer1109@test.local",
      rol: "ALUMNO",
      estado_membresia: "ACTIVA",
      ultimo_entreno_at: "2026-12-03T23:00:00Z", // 20:00 ART del 03/12
      fecha_baja: null,
      created_at: "2026-12-01T15:00:00Z",
      updated_at: "2026-12-03T23:00:00Z",
    } as unknown as Perfil;

    const dataset: LiveSupabaseDataset = {
      alumnos: [alumnoAyer],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      contrataciones: [],
      cobros: [],
      planesMembresia: [],
      alumnoActividades: [],
      estadosAlumno: [
        {
          alumno_id: alumnoAyer.id,
          profesor_asignado_id: null,
          contratacion_id: null,
          estado_contratacion: null,
          fecha_vencimiento: null,
          cobros_vencidos: 0,
          primer_vencimiento_impago: null,
          estado: "SIN_CONTRATACION",
          al_dia: false,
        },
      ],
    };

    useCoachStudioStore.setState({ isLiveDatabase: false });

    const html = renderToStaticMarkup(
      <CoachStudioView
        initialDataset={dataset}
        userRole="ENTRENADOR"
      />,
    );

    expect(html).toContain("Atleta Ayer");
    expect(html).toContain(">Ayer<");
    expect(html).not.toContain("Último entreno: hoy");
  });

  it("B-2: RetentionKpiCards muestra 4 en cartera y 1 con membresía vigente cuando hay 4 activos y 1 al día", () => {
    const kpis4: KpisNegocio = {
      ...crearKpisNegocioVacios("ENTRENADOR"),
      alumnos_activos: 4,
      cantActivas: 4,
      alumnos_al_dia: 1,
      alumnosAlDia: 1,
      alumnos_morosos: 1,
      alumnosMorosos: 1,
    };

    const html = renderToStaticMarkup(
      <RetentionKpiCards
        metricas={{ cantActivas: 4, cantSinPlanEntrenamiento: 1, cantClientesPerdidosMes: 0 }}
        kpis={kpis4}
        onAssignPlanClick={() => {}}
      />,
    );

    expect(html).toContain('data-testid="kpi-cant-activas"');
    expect(html).toContain(">4<");
    expect(html).toContain("en cartera · 1 con membresía vigente");
    expect(html).not.toMatch(/data-testid="kpi-membresia-vigente"[^>]*>con membresía vigente</);
  });

  it("B-1 + Pluralización: CobrosPanel con 1 Pagado, 1 Pendiente y 1 Vencida muestra 1 alumno al día y subtítulos en singular", () => {
    const cobros3: CobroItem[] = [
      {
        id: "c1",
        alumnoId: "alu-pagado",
        alumnoNombre: "Ana Pagada",
        alumnoEmail: "ana@test.local",
        alumnoTelefono: null,
        actividad: "FUNCIONAL",
        contratacionId: "cont-1",
        servicioNombre: "Funcional",
        monto: 50000,
        diaVencimiento: 4,
        fechaVencimiento: "2026-12-04",
        estado: "PAGADO",
      },
      {
        id: "c2",
        alumnoId: "alu-pendiente",
        alumnoNombre: "Beto Pendiente",
        alumnoEmail: "beto@test.local",
        alumnoTelefono: null,
        actividad: "FUNCIONAL",
        contratacionId: "cont-2",
        servicioNombre: "Funcional",
        monto: 45000,
        diaVencimiento: 4,
        fechaVencimiento: "2026-12-04",
        estado: "PENDIENTE",
      },
      {
        id: "c3",
        alumnoId: "alu-vencida",
        alumnoNombre: "Carla Vencida",
        alumnoEmail: "carla@test.local",
        alumnoTelefono: null,
        actividad: "FUNCIONAL",
        contratacionId: "cont-3",
        servicioNombre: "Funcional",
        monto: 50000,
        diaVencimiento: 3,
        fechaVencimiento: "2026-12-03",
        estado: "VENCIDO",
      },
    ];
    useCobrosStore.setState({ cobros: cobros3, isLiveMode: true });

    // Caso ENTRENADOR (deriva KPIs locales de cobros visibles)
    const htmlCoach = renderToStaticMarkup(
      <CobrosPanel kpis={crearKpisNegocioVacios("ENTRENADOR")} isLiveMode={true} userRole="ENTRENADOR" />,
    );
    expect(htmlCoach).toContain("1 pago este mes");
    expect(htmlCoach).toContain("1 cuota próxima a vencer");
    expect(htmlCoach).toContain("1 alumno con cuota vencida");
    // GOZS-1423: la leyenda de la tasa de cobro dice los mismos montos que el porcentaje.
    expect(htmlCoach).toContain("$50.000 de $145.000 facturado");
    expect(htmlCoach).toContain(">34 %<");
    expect(htmlCoach).toContain("1 alumno al día");
    expect(htmlCoach).not.toContain("1 pagos este mes");
    expect(htmlCoach).not.toContain("1 cuotas próximas a vencer");
    expect(htmlCoach).not.toContain("1 alumnos al día");
    expect(htmlCoach).not.toContain("2 alumnos al día");

    // Caso plural (2 pagos, 2 pendientes, 2 alumnos al día)
    const cobrosPlural: CobroItem[] = [
      cobros3[0]!,
      { ...cobros3[0]!, id: "c1b", alumnoId: "alu-pagado-2", contratacionId: "cont-1b" },
      cobros3[1]!,
      { ...cobros3[1]!, id: "c2b", alumnoId: "alu-pendiente-2", contratacionId: "cont-2b" },
    ];
    useCobrosStore.setState({ cobros: cobrosPlural, isLiveMode: true });

    const htmlPlural = renderToStaticMarkup(
      <CobrosPanel kpis={crearKpisNegocioVacios("ENTRENADOR")} isLiveMode={true} userRole="ENTRENADOR" />,
    );
    expect(htmlPlural).toContain("2 pagos este mes");
    expect(htmlPlural).toContain("2 cuotas próximas a vencer");
    expect(htmlPlural).toContain("2 alumnos al día");
  });
});
