import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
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
  CobrosPanel,
  esCobroVencido,
} from "@/components/coach/cobros-panel";
import { esCobroPorVencer } from "@/lib/cobros-formato";
import { diasRelativosAr, fechaCorta, fechaHora, mesAnio } from "@/lib/fechas-ar";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { StudentDetail, type StudentDetailProps } from "@/components/coach/student-detail";
import { IslaMetricas1RM } from "@/components/coach/student-detail/islas/isla-metricas-1rm";
import { crearKpisNegocioVacios, type KpisNegocio } from "@/lib/kpis-negocio";
import { useCobrosStore, type CobroItem } from "@/store/use-cobros-store";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useChatStore } from "@/store/use-chat-store";
import { MOCK_ALUMNOS } from "@/__tests__/fixtures/coach-mock-data";
import type { CobrosSupabaseDataset } from "@/services/cobros-service";
import type { EstadoAlumno, LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Cobro, Perfil } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

function textoTestId(html: string, testId: string): string {
  const m = html.match(new RegExp(`data-testid="${testId}"[^>]*>(.*?)</(div|button|p|span)>`));
  return (m?.[1] ?? "").replace(/<[^>]+>/g, "").trim();
}

function badgesCuota(html: string): string[] {
  return html
    .split('data-testid="columna-cuota-actividad"><div')
    .slice(1)
    .map((celda) => celda.match(/role="status"><span>([^<]+)<\/span>/)?.[1] ?? "");
}

const ALUMNO_PENDIENTE_ID = "11111111-1111-4111-8111-111111111101";
const ALUMNO_SIN_PLAN_ID = "22222222-2222-4222-8222-222222222202";
const ALUMNO_PAUSA_ID = "33333333-3333-4333-8333-333333333303";
const ALUMNO_AL_DIA_ID = "44444444-4444-4444-8444-444444444404";

function crearAlumnoPerfil(id: string, nombre: string): Perfil {
  return {
    ...MOCK_ALUMNOS[0]!,
    id,
    nombre_completo: nombre,
    email: `${id.slice(0, 6)}@dogfood.test`,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    fecha_vencimiento_cuota: "2026-12-31",
    profesor_asignado_id: null,
    fecha_baja: null,
    created_at: "2026-12-03T15:00:00Z",
    updated_at: "2026-12-03T15:00:00Z",
  } as unknown as Perfil;
}

describe("GOZS-1102 (B-N1 + A-N1): /studio/cobros KPIs de entrenador, TZ Argentina y tabs disjuntos", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // 23:30 ART del 03/12/2026 = 02:30 UTC del 04/12/2026 (borde nocturno crítico SSR UTC vs CSR AR)
    vi.setSystemTime(new Date("2026-12-04T02:30:00Z"));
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

  it("B-N1 + A-N1 Gherkin: con propKpis.cobrado === null (ENTRENADOR), 1 PAGADO + 1 PENDIENTE hoy AR de $50.000 muestra $50.000 / $50.000 / 50%, 'hoy' y Vencidos 0 / Por vencer 1", () => {
    const kpisEntrenador: KpisNegocio = crearKpisNegocioVacios("ENTRENADOR");
    expect(kpisEntrenador.cobrado).toBeNull();

    const initialDataset: CobrosSupabaseDataset = {
      cobros: [
        {
          id: "cobro-1",
          contratacion_id: "cont-1",
          alumno_id: ALUMNO_AL_DIA_ID,
          monto: 50000,
          estado: "PAGADO",
          fecha_vencimiento: "2026-12-03",
          concepto: "Pase Libre",
          notas: null,
        } as unknown as Cobro,
        {
          id: "cobro-2",
          contratacion_id: "cont-2",
          alumno_id: ALUMNO_PENDIENTE_ID,
          monto: 50000,
          estado: "PENDIENTE",
          fecha_vencimiento: "2026-12-03",
          concepto: "Pase Libre",
          notas: null,
        } as unknown as Cobro,
      ],
      contrataciones: [],
      planesMembresia: [],
      pagos: [
        {
          id: "pago-1",
          contratacion_id: "cont-1",
          alumno_id: ALUMNO_AL_DIA_ID,
          monto: 50000,
          monto_cobrado: 50000,
          monto_lista: 50000,
          medio_pago: "TRANSFERENCIA",
          estado: "CONFIRMADO",
          confirmado_at: "2026-12-04T02:30:00Z",
          created_at: "2026-12-04T02:30:00Z",
          nota: null,
        } as unknown as CobrosSupabaseDataset["pagos"][number],
      ],
      alumnoActividades: [],
    };

    const initialPerfiles = [
      { id: ALUMNO_AL_DIA_ID, nombre_completo: "Ana Paga", email: "ana@test.ar", telefono: null },
      { id: ALUMNO_PENDIENTE_ID, nombre_completo: "Beto Pendiente", email: "beto@test.ar", telefono: null },
    ];

    const html = renderToStaticMarkup(
      <CobrosPanel
        initialDataset={initialDataset}
        initialPerfiles={initialPerfiles}
        kpis={kpisEntrenador}
        isLiveMode={true}
        userRole="ENTRENADOR"
      />,
    );

    // B-N1: KPIs reales del entrenador (nunca clavados en $0 / 0%)
    expect(textoTestId(html, "kpi-ingresos-mes")).toBe("$50.000");
    expect(textoTestId(html, "kpi-cobranza-pendiente")).toBe("$50.000");
    expect(textoTestId(html, "kpi-vencido")).toBe("$0");
    expect(textoTestId(html, "kpi-tasa-cobranza")).toBe("50 %");

    // A-N1: a las 23:30 ART del 03/12/2026 (02:30 UTC del 04/12), vence "hoy" (nunca "ayer") y el pago muestra "3 dic"
    expect(html).toContain("3 dic 2026");
    expect(html).toContain(">hoy<");
    expect(html).not.toContain(">ayer<");
    expect(html).toContain("3 dic");

    // A-N1: tabs estrictamente disjuntos
    expect(textoTestId(html, "filtro-vencidos-btn")).toBe("Vencidas 0");
    expect(textoTestId(html, "filtro-pendientes-btn")).toBe("Por vencer 1");
    expect(html).toContain("1 cuota próxima a vencer");

    // A-N1: paridad exacta de HTML entre SSR (TZ=UTC) y CSR (TZ=America/Argentina/Buenos_Aires) — cero React #418
    const prevTz = process.env.TZ;
    try {
      process.env.TZ = "UTC";
      const htmlUtc = renderToStaticMarkup(
        <CobrosPanel
          initialDataset={initialDataset}
          initialPerfiles={initialPerfiles}
          kpis={kpisEntrenador}
          isLiveMode={true}
          userRole="ENTRENADOR"
        />,
      );
      process.env.TZ = "America/Argentina/Buenos_Aires";
      const htmlAr = renderToStaticMarkup(
        <CobrosPanel
          initialDataset={initialDataset}
          initialPerfiles={initialPerfiles}
          kpis={kpisEntrenador}
          isLiveMode={true}
          userRole="ENTRENADOR"
        />,
      );
      expect(htmlUtc).toBe(htmlAr);
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });

  it("B-N1: tras marcar el segundo cobro como PAGADO en el store, los KPIs reactivos pasan a $100.000 / $0 / 100%", () => {
    const kpisEntrenador = crearKpisNegocioVacios("ENTRENADOR");
    const items: CobroItem[] = [
      {
        id: "c1",
        alumnoId: ALUMNO_AL_DIA_ID,
        alumnoNombre: "Ana Paga",
        alumnoEmail: "ana@test.ar",
        alumnoTelefono: null,
        actividad: null,
        contratacionId: "cont-1",
        servicioNombre: "Pase Libre",
        monto: 50000,
        diaVencimiento: 3,
        fechaVencimiento: "2026-12-03",
        estado: "PAGADO",
      },
      {
        id: "c2",
        alumnoId: ALUMNO_PENDIENTE_ID,
        alumnoNombre: "Beto Pendiente",
        alumnoEmail: "beto@test.ar",
        alumnoTelefono: null,
        actividad: null,
        contratacionId: "cont-2",
        servicioNombre: "Pase Libre",
        monto: 50000,
        diaVencimiento: 3,
        fechaVencimiento: "2026-12-03",
        estado: "PAGADO",
      },
    ];
    useCobrosStore.setState({ cobros: items, isLiveMode: true });

    const html = renderToStaticMarkup(
      <CobrosPanel kpis={kpisEntrenador} isLiveMode={true} userRole="ENTRENADOR" />,
    );
    expect(textoTestId(html, "kpi-ingresos-mes")).toBe("$100.000");
    expect(textoTestId(html, "kpi-cobranza-pendiente")).toBe("$0");
    expect(textoTestId(html, "kpi-tasa-cobranza")).toBe("100 %");
  });

  it("A-N1: VENCIDOS y PENDIENTES ('Por vencer') son estrictamente disjuntos cuando un PENDIENTE tiene fecha pasada", () => {
    const hoyIso = "2026-12-03";
    const vencidoPorFecha: CobroItem = {
      id: "c-atrasado",
      alumnoId: ALUMNO_PENDIENTE_ID,
      alumnoNombre: "Carlos Atrasado",
      alumnoEmail: "carlos@test.ar",
      alumnoTelefono: null,
      actividad: null,
      contratacionId: "cont-atrasado",
      servicioNombre: "Funcional",
      monto: 40000,
      diaVencimiento: 1,
      fechaVencimiento: "2026-12-01",
      estado: "PENDIENTE",
    };
    const venceHoy: CobroItem = {
      id: "c-hoy",
      alumnoId: ALUMNO_AL_DIA_ID,
      alumnoNombre: "Diana Hoy",
      alumnoEmail: "diana@test.ar",
      alumnoTelefono: null,
      actividad: null,
      contratacionId: "cont-hoy",
      servicioNombre: "Funcional",
      monto: 50000,
      diaVencimiento: 3,
      fechaVencimiento: "2026-12-03",
      estado: "PENDIENTE",
    };

    expect(esCobroVencido(vencidoPorFecha, hoyIso)).toBe(true);
    expect(esCobroPorVencer(vencidoPorFecha, hoyIso)).toBe(false);
    expect(esCobroVencido(venceHoy, hoyIso)).toBe(false);
    expect(esCobroPorVencer(venceHoy, hoyIso)).toBe(true);

    useCobrosStore.setState({ cobros: [vencidoPorFecha, venceHoy], isLiveMode: true });

    const htmlTodos = renderToStaticMarkup(<CobrosPanel isLiveMode={true} />);
    expect(textoTestId(htmlTodos, "filtro-vencidos-btn")).toBe("Vencidas 1");
    expect(textoTestId(htmlTodos, "filtro-pendientes-btn")).toBe("Por vencer 1");
    expect(htmlTodos).toContain("1 cuota próxima a vencer");

    const htmlVencidos = renderToStaticMarkup(
      <CobrosPanel isLiveMode={true} initialFiltroEstado="VENCIDOS" />,
    );
    expect(htmlVencidos).toContain("Carlos Atrasado");
    expect(htmlVencidos).not.toContain("Diana Hoy");

    const htmlPorVencer = renderToStaticMarkup(
      <CobrosPanel isLiveMode={true} initialFiltroEstado="PENDIENTES" />,
    );
    expect(htmlPorVencer).toContain("Diana Hoy");
    expect(htmlPorVencer).not.toContain("Carlos Atrasado");
  });

  it("A-N1: helpers de fecha fijan TZ America/Argentina/Buenos_Aires para consistencia SSR (UTC) / CSR (AR)", () => {
    const prevTz = process.env.TZ;
    try {
      const evaluarEnTz = (tz: string) => {
        process.env.TZ = tz;
        return {
          cortaIso: fechaCorta("2026-12-04T02:30:00Z"),
          cortaFecha: fechaCorta("2026-12-03"),
          mesAnio: mesAnio(new Date("2026-12-01T02:30:00Z")),
          fechaHora: fechaHora("2026-12-04T02:30:00Z"),
          relHoy: diasRelativosAr("2026-12-03", "2026-12-03"),
          relAyer: diasRelativosAr("2026-12-02", "2026-12-03"),
        };
      };

      const enUtc = evaluarEnTz("UTC");
      const enAr = evaluarEnTz("America/Argentina/Buenos_Aires");

      expect(enUtc).toEqual(enAr);
      expect(enUtc.cortaIso).toBe("3 dic 2026");
      expect(enUtc.cortaFecha).toBe("3 dic 2026");
      expect(enUtc.mesAnio).toBe("Noviembre de 2026");
      expect(enUtc.fechaHora).toContain("3 dic 2026");
      expect(enUtc.fechaHora).toContain("23:30");
      expect(enUtc.relHoy).toBe("hoy");
      expect(enUtc.relAyer).toBe("ayer");
    } finally {
      if (prevTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = prevTz;
      }
    }
  });
});

describe("GOZS-1102 (B-N2): coherencia 'Pendiente' / 'Sin plan' en /studio y header de StudentDetail", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-04T02:30:00Z"));
    useChatStore.getState().resetToDefaults();
    useCobrosStore.setState({ cobros: [], planes: [], pagosHistorial: [], isLiveMode: true });
    useCoachStudioStore.setState({
      contrataciones: [],
      estadosAlumno: undefined,
      isLiveDatabase: true,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("B-N2 Gherkin (/studio): alumno con cobro PENDIENTE de $50.000 aparece en 'Pago pendiente' con badge 'Pendiente' (nunca 'Al día') y 'Sin plan'/'En pausa' NO entran en 'Pago pendiente'", () => {
    const dataset: LiveSupabaseDataset = {
      alumnos: [
        crearAlumnoPerfil(ALUMNO_PENDIENTE_ID, "Alumno Con Cobro Pendiente"),
        crearAlumnoPerfil(ALUMNO_SIN_PLAN_ID, "Alumno Sin Plan"),
        crearAlumnoPerfil(ALUMNO_PAUSA_ID, "Alumno En Pausa"),
        crearAlumnoPerfil(ALUMNO_AL_DIA_ID, "Alumno Al Dia"),
      ],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      cobros: [
        {
          id: "cobro-pend",
          contratacion_id: "cont-pend",
          alumno_id: ALUMNO_PENDIENTE_ID,
          monto: 50000,
          estado: "PENDIENTE",
          fecha_vencimiento: "2026-12-03",
        } as unknown as Cobro,
        {
          id: "cobro-pag",
          contratacion_id: "cont-pag",
          alumno_id: ALUMNO_AL_DIA_ID,
          monto: 50000,
          estado: "PAGADO",
          fecha_vencimiento: "2026-12-31",
        } as unknown as Cobro,
      ],
      estadosAlumno: [
        // v_estado_alumno devuelve AL_DIA cuando el cobro PENDIENTE vence hoy (no < hoy): el cobro PENDIENTE debe prevalecer
        { alumno_id: ALUMNO_PENDIENTE_ID, estado: "AL_DIA", al_dia: true, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno,
        { alumno_id: ALUMNO_SIN_PLAN_ID, estado: "SIN_CONTRATACION", al_dia: false, fecha_vencimiento: null, cobros_vencidos: 0 } as EstadoAlumno,
        { alumno_id: ALUMNO_PAUSA_ID, estado: "EN_PAUSA", al_dia: false, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno,
        { alumno_id: ALUMNO_AL_DIA_ID, estado: "AL_DIA", al_dia: true, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno,
      ],
    };

    const htmlTodos = renderToStaticMarkup(<CoachStudioView initialDataset={dataset} coachName="Coach" />);
    expect(textoTestId(htmlTodos, "chip-filtro-al-dia")).toBe("Al día 1");
    expect(textoTestId(htmlTodos, "chip-filtro-pago-pendiente")).toBe("Por vencer 1");
    expect(textoTestId(htmlTodos, "chip-filtro-vencida")).toBe("Vencida 0");
    expect(badgesCuota(htmlTodos).sort()).toEqual(["Al día", "En pausa", "Por vencer", "Sin plan"]);

    const htmlFiltroPendiente = renderToStaticMarkup(
      <CoachStudioView initialDataset={dataset} coachName="Coach" initialEstado="pago_pendiente" />,
    );
    const directorioStart = htmlFiltroPendiente.indexOf('id="directorio-alumnos-body"');
    expect(directorioStart).toBeGreaterThan(-1);
    const directorioHtml = htmlFiltroPendiente.slice(directorioStart);

    expect(directorioHtml).toContain("Alumno Con Cobro Pendiente");
    expect(directorioHtml).not.toContain("Alumno Sin Plan");
    expect(directorioHtml).not.toContain("Alumno En Pausa");
    expect(directorioHtml).not.toContain("Alumno Al Dia");
  });

  it("B-N2 Gherkin (ficha): alumno con cobro PENDIENTE de $50.000 y perfiles.estado_membresia='ACTIVA' muestra 'Pago pendiente' en header (nunca 'Al día')", () => {
    const alumnoPendiente = crearAlumnoPerfil(ALUMNO_PENDIENTE_ID, "Alumno Con Cobro Pendiente");
    useCobrosStore.setState({
      cobros: [
        {
          id: "cobro-pend",
          alumnoId: ALUMNO_PENDIENTE_ID,
          alumnoNombre: alumnoPendiente.nombre_completo,
          alumnoEmail: alumnoPendiente.email ?? "",
          alumnoTelefono: null,
          actividad: null,
          contratacionId: "cont-pend",
          servicioNombre: "Pase Libre",
          monto: 50000,
          diaVencimiento: 3,
          fechaVencimiento: "2026-12-03",
          estado: "PENDIENTE",
        },
      ],
      isLiveMode: true,
    });
    useCoachStudioStore.setState({
      isLiveDatabase: true,
      estadosAlumno: [
        { alumno_id: ALUMNO_PENDIENTE_ID, estado: "AL_DIA", al_dia: true, fecha_vencimiento: "2026-12-31", cobros_vencidos: 0 } as EstadoAlumno,
      ],
    });

    const props: StudentDetailProps = {
      alumno: alumnoPendiente,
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

    const html = renderToStaticMarkup(<StudentDetail {...props} />);
    const header = html.substring(
      html.indexOf('data-testid="student-detail-header"'),
      html.indexOf('data-testid="student-detail-modular-canvas"'),
    );

    expect(header).toContain("Por vencer");
    expect(header).not.toContain("Al día");
    expect(html).toContain("$50.000");
  });
});

describe("GOZS-1102 (B-N3): Fuerza y progreso nunca inventa 'Press Militar' y muestra solo ejercicios reales", () => {
  it("B-N3 Gherkin: con registros el mismo día de Press Plano con Barra, Remo Inclinado Agarre Prono con Barra y Sentadilla con Barra muestra esos 3 y NUNCA Press Militar", () => {
    const historialMismoDia: HistoricalLoadEntry[] = [
      {
        sesion: {
          id: "ses-dia-1",
          alumno_id: ALUMNO_AL_DIA_ID,
          dia_id: null,
          fecha: "2026-12-03T18:00:00Z",
          estado: "COMPLETADA",
        } as unknown as HistoricalLoadEntry["sesion"],
        series: [
          {
            id: "s-1",
            sesion_id: "ses-dia-1",
            ejercicio_id: "ej-press-plano",
            ejercicioNombre: "Press Plano con Barra",
            numero_serie: 1,
            peso_kg: 80,
            reps_hechas: 8,
            completada: true,
          },
          {
            id: "s-2",
            sesion_id: "ses-dia-1",
            ejercicio_id: "ej-remo",
            ejercicioNombre: "Remo Inclinado Agarre Prono con Barra",
            numero_serie: 1,
            peso_kg: 70,
            reps_hechas: 10,
            completada: true,
          },
          {
            id: "s-3",
            sesion_id: "ses-dia-1",
            ejercicio_id: "ej-sentadilla",
            ejercicioNombre: "Sentadilla con Barra",
            numero_serie: 1,
            peso_kg: 110,
            reps_hechas: 6,
            completada: true,
          },
        ] as unknown as HistoricalLoadEntry["series"],
      },
    ];

    const html = renderToStaticMarkup(
      <IslaMetricas1RM
        historialCargas={historialMismoDia}
        pesoCorporalActual={78}
        isCollapsed={false}
        onToggleCollapse={vi.fn()}
      />,
    );

    expect(html).toContain("Press Plano con Barra");
    expect(html).toContain("Remo Inclinado Agarre Prono con Barra");
    expect(html).toContain("Sentadilla con Barra");
    expect(html).not.toContain("Press Militar");
    expect(html).not.toContain("Peso Muerto");
    expect(html).toContain("0 de 3 en progresión");
  });
});
