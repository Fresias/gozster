import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { mapaEstadoCobros, resolverEstadoCuotaDirectorio, type EstadoCuotaDirectorio } from "@/lib/estado-cuota-directorio";
import { claveDia } from "@/lib/hora-gimnasio";
import type { EstadoAlumno, LiveSupabaseDataset } from "@/services/alumnos-service";
import type { Cobro, Perfil } from "@/types/database.types";

// GOZS-1693: en Inicio un alumno al día pasaba por "Vencida" y terminaba en "Sin plan" al pasar el
// mouse, scrollear o ir a Cobros. Causas:
//  1. Con la `cuota` del servidor (sin cobros ni v_estado_alumno en cliente) el badge no tomaba su
//     etiqueta de esa cuota: SIN_PLAN / EN_PAUSA / PENDIENTE sin fecha caían en "Vencida".
//  2. El hover lee v_estado_alumno solo para un lote de alumnos: el mapa deja de ser null y cualquier
//     alumno sin fila en ese lote (pero con cobros PAGADO en el store, p. ej. tras Cobros) pasaba a SIN_PLAN.
//  3. El fallback por `fecha_vencimiento_cuota` contaba milisegundos contra UTC (desfase de 3 h).

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(globalThis.location?.search ?? ""),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
}));

const AL_DIA = "16930000-0000-4000-8000-000000000001";
const SIN_PLAN = "16930000-0000-4000-8000-000000000002";
const VENCIDA = "16930000-0000-4000-8000-000000000003";
const EN_PAUSA = "16930000-0000-4000-8000-000000000004";

type PerfilConCuota = Perfil & { cuota: EstadoCuotaDirectorio | null };

function alumno(id: string, nombre: string, cuota: EstadoCuotaDirectorio | null): PerfilConCuota {
  // Perfil sin datos legados de cuota: el estado tiene que salir de la proyección / la vista.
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
  } as unknown as PerfilConCuota;
}

function fila(alumno_id: string, estado: EstadoAlumno["estado"]): EstadoAlumno {
  return {
    alumno_id,
    estado,
    al_dia: estado === "AL_DIA" || estado === "POR_VENCER",
    fecha_vencimiento: "2027-01-16",
    cobros_vencidos: estado === "VENCIDA" ? 1 : 0,
  } as EstadoAlumno;
}

function cobro(alumnoId: string, estado: string, fecha: string): Cobro {
  return {
    id: `k-${alumnoId}`,
    contratacion_id: `c-${alumnoId}`,
    alumno_id: alumnoId,
    monto: 1000,
    estado,
    fecha_vencimiento: fecha,
    concepto: null,
    notas: null,
  } as unknown as Cobro;
}

const ALUMNOS = [
  alumno(AL_DIA, "Ana Aldía", "AL_DIA"),
  alumno(SIN_PLAN, "Beto Sinplan", "SIN_PLAN"),
  alumno(VENCIDA, "Carla Vencida", "VENCIDA"),
  alumno(EN_PAUSA, "Dani Pausa", "EN_PAUSA"),
];

function dataset(extra: Partial<LiveSupabaseDataset>): LiveSupabaseDataset {
  return { alumnos: ALUMNOS, planes: [], dias: [], ejerciciosEnRutina: [], ejercicios: [], ...extra };
}

/** Etiqueta del badge de cuota por alumno (en el orden del directorio: alfabético). */
function badgesPorNombre(html: string): Record<string, string> {
  const res: Record<string, string> = {};
  const celdas = html.split('data-testid="columna-cuota-actividad"><div').slice(1);
  const nombres = [...ALUMNOS].map((a) => a.nombre_completo!).sort((a, b) => a.localeCompare(b));
  celdas.forEach((celda, i) => {
    res[nombres[i]!] = celda.match(/role="status"><span>([^<]+)<\/span>/)?.[1] ?? "";
  });
  return res;
}

const ESPERADO = {
  "Ana Aldía": "Al día",
  "Beto Sinplan": "Sin plan",
  "Carla Vencida": "Vencida",
  "Dani Pausa": "En pausa",
};

describe("GOZS-1693 · estado de cuota estable en Inicio", () => {
  beforeEach(() => {
    seedCobrosStore();
  });

  describe("CoachStudioView: misma etiqueta antes y después del hover / Cobros", () => {
    it("GIVEN la cuota del servidor y nada cargado en cliente WHEN se abre Inicio THEN cada alumno muestra su estado real desde el primer render", () => {
      const html = renderToStaticMarkup(<CoachStudioView initialDataset={dataset({})} coachName="Coach" />);
      expect(badgesPorNombre(html)).toEqual(ESPERADO);
    });

    it("GIVEN un hover que trajo v_estado_alumno solo de otro alumno y cobros PAGADO de Cobros WHEN se re-renderiza THEN el alumno al día sigue 'Al día' (no 'Sin plan')", () => {
      const html = renderToStaticMarkup(
        <CoachStudioView
          initialDataset={dataset({
            // Lote parcial: solo la fila de Carla (la que se señaló).
            estadosAlumno: [fila(VENCIDA, "VENCIDA")],
            // Cobros que dejó la pantalla de Cobros: el de Ana está pagado.
            cobros: [cobro(AL_DIA, "PAGADO", "2026-12-16"), cobro(VENCIDA, "PENDIENTE", "2026-12-01")],
          })}
          coachName="Coach"
        />,
      );
      expect(badgesPorNombre(html)).toEqual(ESPERADO);
    });

    it("GIVEN cuota de servidor VENCIDA y un cobro PAGADO registrado en la sesión WHEN se vuelve a Inicio THEN muestra 'Al día'", () => {
      // Cobrar y volver a Inicio antes de que se relea vista_alumnos: con y sin lote parcial de la vista.
      for (const estadosAlumno of [undefined, [fila(SIN_PLAN, "SIN_CONTRATACION")]]) {
        const html = renderToStaticMarkup(
          <CoachStudioView
            initialDataset={dataset({ estadosAlumno, cobros: [cobro(VENCIDA, "PAGADO", "2026-12-16")] })}
            coachName="Coach"
          />,
        );
        expect(badgesPorNombre(html)).toEqual({ ...ESPERADO, "Carla Vencida": "Al día" });
      }
    });

    it("GIVEN el lote completo de v_estado_alumno WHEN se re-renderiza THEN coincide con la cuota del servidor", () => {
      const html = renderToStaticMarkup(
        <CoachStudioView
          initialDataset={dataset({
            estadosAlumno: [
              fila(AL_DIA, "POR_VENCER"),
              fila(SIN_PLAN, "SIN_CONTRATACION"),
              fila(VENCIDA, "VENCIDA"),
              fila(EN_PAUSA, "EN_PAUSA"),
            ],
            cobros: [cobro(AL_DIA, "PAGADO", "2026-12-16")],
          })}
          coachName="Coach"
        />,
      );
      expect(badgesPorNombre(html)).toEqual(ESPERADO);
    });
  });

  describe("resolverEstadoCuotaDirectorio", () => {
    const ahora = Date.parse("2026-12-20T15:00:00Z");
    const perfil = (id: string) => ({ id, fecha_vencimiento_cuota: null, estado_membresia: null }) as never;

    it("al día, vencida, sin plan y en pausa salen de la fila de la vista", () => {
      const mapa = new Map<string | null, EstadoAlumno>([
        [AL_DIA, fila(AL_DIA, "AL_DIA")],
        [VENCIDA, fila(VENCIDA, "VENCIDA")],
        [SIN_PLAN, fila(SIN_PLAN, "SIN_CONTRATACION")],
        [EN_PAUSA, fila(EN_PAUSA, "EN_PAUSA")],
      ]);
      expect(resolverEstadoCuotaDirectorio(perfil(AL_DIA), null, mapa, ahora)).toBe("AL_DIA");
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), null, mapa, ahora)).toBe("VENCIDA");
      expect(resolverEstadoCuotaDirectorio(perfil(SIN_PLAN), null, mapa, ahora)).toBe("SIN_PLAN");
      expect(resolverEstadoCuotaDirectorio(perfil(EN_PAUSA), null, mapa, ahora)).toBe("EN_PAUSA");
    });

    it("sin fila en un lote parcial y con cuota del servidor: manda la cuota (aunque haya cobros PAGADO)", () => {
      const parcial = new Map<string | null, EstadoAlumno>([[VENCIDA, fila(VENCIDA, "VENCIDA")]]);
      const cobros = new Map([[AL_DIA, "PAGADO" as const]]);
      expect(resolverEstadoCuotaDirectorio(perfil(AL_DIA), cobros, parcial, ahora, "AL_DIA")).toBe("AL_DIA");
      expect(resolverEstadoCuotaDirectorio(perfil(SIN_PLAN), null, parcial, ahora, "SIN_PLAN")).toBe("SIN_PLAN");
      expect(resolverEstadoCuotaDirectorio(perfil(EN_PAUSA), null, parcial, ahora, "EN_PAUSA")).toBe("EN_PAUSA");
    });

    it("un cobro PAGADO de la sesión gana sobre una cuota de servidor VENCIDA o PENDIENTE sin fila (cobrar y volver)", () => {
      const pagado = new Map([[VENCIDA, "PAGADO" as const]]);
      const parcial = new Map<string | null, EstadoAlumno>([[AL_DIA, fila(AL_DIA, "AL_DIA")]]);
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), pagado, null, ahora, "VENCIDA")).toBe("AL_DIA");
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), pagado, parcial, ahora, "VENCIDA")).toBe("AL_DIA");
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), pagado, null, ahora, "PENDIENTE")).toBe("AL_DIA");
      // Un pago no saca de la pausa ni crea un plan: esas cuotas del servidor se mantienen.
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), pagado, null, ahora, "EN_PAUSA")).toBe("EN_PAUSA");
      expect(resolverEstadoCuotaDirectorio(perfil(VENCIDA), pagado, parcial, ahora, "SIN_PLAN")).toBe("SIN_PLAN");
    });

    it("con fila leída, la vista gana sobre la cuota del servidor (dato más nuevo)", () => {
      const mapa = new Map<string | null, EstadoAlumno>([[AL_DIA, fila(AL_DIA, "VENCIDA")]]);
      expect(resolverEstadoCuotaDirectorio(perfil(AL_DIA), null, mapa, ahora, "AL_DIA")).toBe("VENCIDA");
    });

    it("un cobro VENCIDO o PENDIENTE de la sesión sigue ganando a la cuota del servidor", () => {
      expect(resolverEstadoCuotaDirectorio(perfil(AL_DIA), new Map([[AL_DIA, "VENCIDO" as const]]), null, ahora, "AL_DIA")).toBe("VENCIDA");
      expect(resolverEstadoCuotaDirectorio(perfil(AL_DIA), new Map([[AL_DIA, "PENDIENTE" as const]]), null, ahora, "AL_DIA")).toBe("PENDIENTE");
    });

    it("sin vista ni cuota del servidor, un alumno sin datos es 'Sin plan'", () => {
      expect(resolverEstadoCuotaDirectorio(perfil(SIN_PLAN), null, null, ahora)).toBe("SIN_PLAN");
    });
  });

  describe("bordes de fecha en hora AR (v_estado_alumno: vencido si fecha < hoy AR)", () => {
    // 23:30 AR del 20/12 = 02:30 UTC del 21/12; 00:30 AR del 21/12 = 03:30 UTC del 21/12.
    const INSTANTES = [
      { nombre: "23:30 AR", ahora: Date.parse("2026-12-21T02:30:00Z"), hoy: "2026-12-20" },
      { nombre: "00:30 AR", ahora: Date.parse("2026-12-21T03:30:00Z"), hoy: "2026-12-21" },
    ];
    const sumarDias = (iso: string, n: number) => {
      const d = new Date(`${iso}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + n);
      return d.toISOString().slice(0, 10);
    };

    for (const { nombre, ahora, hoy } of INSTANTES) {
      it(`${nombre}: claveDia da el día AR (${hoy})`, () => {
        expect(claveDia(new Date(ahora))).toBe(hoy);
      });

      it(`${nombre}: fallback por fecha_vencimiento_cuota — ayer VENCIDA, hoy y mañana no`, () => {
        const conVence = (fecha: string) =>
          resolverEstadoCuotaDirectorio(
            { id: AL_DIA, fecha_vencimiento_cuota: fecha, estado_membresia: null } as never,
            null,
            null,
            ahora,
          );
        expect(conVence(sumarDias(hoy, -1))).toBe("VENCIDA");
        expect(conVence(hoy)).toBe("PENDIENTE");
        expect(conVence(sumarDias(hoy, 1))).toBe("PENDIENTE");
      });

      it(`${nombre}: mapaEstadoCobros — cobro impago de ayer VENCIDO, de hoy y mañana PENDIENTE`, () => {
        const hoyIso = claveDia(new Date(ahora));
        const mapa = mapaEstadoCobros(
          [
            { alumnoId: "ayer", estado: "PENDIENTE", fechaVencimiento: sumarDias(hoy, -1) },
            { alumnoId: "hoy", estado: "PENDIENTE", fechaVencimiento: hoy },
            { alumnoId: "manana", estado: "PENDIENTE", fechaVencimiento: sumarDias(hoy, 1) },
            { alumnoId: "pagado", estado: "PAGADO", fechaVencimiento: sumarDias(hoy, -1) },
          ],
          hoyIso,
        );
        expect(Object.fromEntries(mapa)).toEqual({ ayer: "VENCIDO", hoy: "PENDIENTE", manana: "PENDIENTE", pagado: "PAGADO" });
      });
    }
  });
});
