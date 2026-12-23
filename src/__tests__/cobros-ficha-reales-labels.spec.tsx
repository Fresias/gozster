import { seedCobrosStore } from "@/__tests__/fixtures/store-seeders";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { crearPostgrestFalso } from "./helpers/postgrest-falso";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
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
      typeof sel === "function"
        ? sel(mod.useCoachStudioStore.getState())
        : mod.useCoachStudioStore.getState(),
    mod.useCoachStudioStore,
  );
  return { ...mod, useCoachStudioStore: hook };
});

import { ActivityLabels } from "@/components/coach/activity-labels";
import { CoachStudioView } from "@/components/coach/coach-studio-view";
import { CobrosPanel } from "@/components/coach/cobros-panel";
import { InviteStudentModal } from "@/components/coach/invite-student-modal";
import { ModalAsignarPlan } from "@/components/coach/modal-asignar-plan";
import { StudentDetail } from "@/components/coach/student-detail";
import { IslaAdministrativa } from "@/components/coach/student-detail/islas/isla-administrativa";
import { derivarLabelsActividadAlumno } from "@/lib/alumno-actividades";
import * as supabaseBrowser from "@/lib/supabase/browser";
import { supabase } from "@/lib/supabase/client";
import { fireEvent, render } from "@/test-utils/no-demo-literals";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useCobrosStore, ultimaSuscripcionPorContrato } from "@/store/use-cobros-store";
import type { AlumnoActividad, Contratacion, Perfil, PlanEntrenamiento, PlanMembresia } from "@/types/database.types";

const ALU_1 = "11111111-1111-4111-8111-111111111111";
const ALU_2 = "22222222-2222-4222-8222-222222222222";
const COACH_ID = "33333333-3333-4333-8333-333333333333";
const PLAN_FUNC_ID = "44444444-4444-4444-8444-444444444441";
const PLAN_BOX_ID = "44444444-4444-4444-8444-444444444442";
const PLAN_LIBRE_ID = "44444444-4444-4444-8444-444444444443";

function makeAlumno(id: string, nombre: string, email: string): Perfil {
  return {
    id,
    nombre_completo: nombre,
    email,
    telefono: null,
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: COACH_ID,
    fecha_baja: null,
    fecha_vencimiento_cuota: null,
    ultimo_entreno_at: null,
    created_at: "2026-10-01T10:00:00Z",
    updated_at: "2026-10-01T10:00:00Z",
  };
}

describe("GOZS-642: Cobros reales Supabase, sin fallback Ficha, precio editable + Pagó y labels B/F/P", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    seedCobrosStore();
    useCoachStudioStore.setState({
      alumnos: [],
      planes: [],
      dias: [],
      ejerciciosEnRutina: [],
      ejercicios: [],
      contrataciones: [],
      alumnoActividades: [],
      filtroActividad: "TODAS",
      isLiveDatabase: true,
    });
  });

  describe("1. Sin fallback engañoso en Ficha e IslaAdministrativa", () => {
    it("GIVEN un alumno sin plan comercial asignado WHEN se abre su Ficha THEN muestra 'Sin plan asignado' y nunca 'Pase libre · Funcional + Boxeo' ni '$40.000'", () => {
      useCobrosStore.setState({ cobros: [], planes: [], isLiveMode: true });
      const alumnoSinPlan = makeAlumno(ALU_1, "Carlos SinPlan", "carlos@test.local");

      const htmlIsla = renderToStaticMarkup(
        <IslaAdministrativa
          isCollapsed={false}
          onToggleCollapse={vi.fn()}
          onAsignarPlan={vi.fn()}
        />,
      );
      expect(htmlIsla).toContain("Sin plan asignado");
      expect(htmlIsla).toContain('data-testid="btn-asignar-plan-desde-membresia"');
      expect(htmlIsla).not.toContain("Pase libre · Funcional + Boxeo");
      expect(htmlIsla).not.toContain("$40.000");

      const htmlDetalle = renderToStaticMarkup(
        <StudentDetail
          alumno={alumnoSinPlan}
          activeTab="rutina_actual"
          onTabChange={vi.fn()}
          onBack={vi.fn()}
          rutinaActiva={null}
          historialPlanes={[]}
          dias={[]}
          ejerciciosEnRutina={[]}
          ejerciciosCatalogo={[]}
          onOpenHistoricalLoads={vi.fn()}
          onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
          isOffline={false}
        />,
      );

      expect(htmlDetalle).toContain("Sin plan asignado");
      expect(htmlDetalle).not.toContain("Pase libre · Funcional + Boxeo");
      expect(htmlDetalle).not.toContain("$40.000");
    });
  });

  describe("2. Cobros reales Supabase: cargarCobros, syncWithLiveAlumnos, registrarPago y asignar adicional", () => {
    it("cargarCobros lee tablas reales de Supabase cuando hay sesión y syncWithLiveAlumnos no borra cobros reales", async () => {
      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: COACH_ID } as any },
        error: null,
      });

      const rowsByTable: Record<string, Record<string, unknown>[]> = {
          cobros: [
            {
              id: "55555555-5555-4555-8555-555555555551",
              contratacion_id: "66666666-6666-4666-8666-666666666661",
              alumno_id: ALU_1,
              periodo: "2026-11-01",
              monto: 25000,
              fecha_vencimiento: "2026-11-25",
              estado: "PAGADO",
              concepto: "Funcional 2x",
              notas: null,
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ],
          contrataciones: [
            {
              id: "66666666-6666-4666-8666-666666666661",
              alumno_id: ALU_1,
              plan_membresia_id: PLAN_FUNC_ID,
              actividad: "FUNCIONAL",
              tipo_servicio: "PRESENCIAL",
              precio_pactado: 25000,
              estado: "VIGENTE",
              dia_vencimiento: 25,
              dias_aviso_previo: 5,
              fecha_inicio: "2026-11-01",
              fecha_fin: "2026-12-01",
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ],
          planes_membresia: [
            {
              id: PLAN_FUNC_ID,
              nombre: "Funcional 2x",
              limite_semanal: 2,
              cantidad_actividades: 1,
              duracion_meses: 1,
              precio: 25000,
              activo: true,
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ],
          pagos: [
            {
              id: "77777777-7777-4777-8777-777777777771",
              contratacion_id: "66666666-6666-4666-8666-666666666661",
              alumno_id: ALU_1,
              cobro_id: "55555555-5555-4555-8555-555555555551",
              monto: 20000,
              monto_lista: 25000,
              monto_cobrado: 20000,
              medio_pago: "TRANSFERENCIA",
              estado: "CONFIRMADO",
              nota: "Descuento 20% acordado",
              confirmado_at: "2026-11-05T10:00:00Z",
              created_at: "2026-11-05T10:00:00Z",
              updated_at: "2026-11-05T10:00:00Z",
            },
          ],
          alumno_actividades: [],
          perfiles: [
            { id: ALU_1, nombre_completo: "Ana Real", email: "ana@real.local", telefono: null },
          ],
        };

      // OPT-12: lecturas acotadas por PostgREST, primera página por `vista_pagos` y gráfico por el agregado.
      const falso = crearPostgrestFalso(rowsByTable);
      const fromMock = vi.spyOn(supabase, "from").mockImplementation(falso.from as any);
      vi.spyOn(supabase, "rpc").mockImplementation((async (fn: string) => {
        if (fn === "vista_pagos") return { data: { filas: rowsByTable.pagos, cursor: null }, error: null };
        if (fn === "kpi_ingresos_mensuales") {
          return {
            data: {
              desde: "2025-01-01",
              hasta: "2026-12-31",
              anio_ultimo_pago: 2026,
              meses: [{ mes: "2026-11-01", categoria: "FUNCIONAL", total: 20000, cantidad: 1, cantidad_positivos: 1 }],
              dias: [],
            },
            error: null,
          };
        }
        throw new Error(`rpc inesperada ${fn}`);
      }) as any);

      await useCobrosStore.getState().cargarCobros();

      expect(fromMock).toHaveBeenCalledWith("cobros");
      expect(fromMock).toHaveBeenCalledWith("planes_membresia");

      const cobrosCargados = useCobrosStore.getState().cobros;
      expect(cobrosCargados).toHaveLength(1);
      expect(cobrosCargados[0]!.alumnoNombre).toBe("Ana Real");
      expect(cobrosCargados[0]!.servicioNombre).toBe("Funcional 2x");
      expect(cobrosCargados[0]!.monto).toBe(25000);
      expect(cobrosCargados[0]!.montoLista).toBe(25000);
      expect(cobrosCargados[0]!.ultimoPago?.monto).toBe(20000);
      expect(cobrosCargados[0]!.ultimoPago?.montoLista).toBe(25000);
      expect(cobrosCargados[0]!.ultimoPago?.descuento).toBe(5000);

      // OPT-12: el gráfico anual suma lo cobrado (20.000, no la lista) desde el agregado, sin repetir el
      // último pago de la cuota.
      expect(useCobrosStore.getState().pagosHistorial).toEqual([]);
      expect(useCobrosStore.getState().kpiIngresosAnual(2026, "TODAS").totalAnual).toBe(20000);

      // syncWithLiveAlumnos con lista parcial no debe borrar cobros reales
      useCobrosStore.getState().syncWithLiveAlumnos([{ id: ALU_2 }]);
      expect(useCobrosStore.getState().cobros).toHaveLength(1);
    });

    it("CoachStudioView no duplica cargarCobros ni filtra con DEMO_* cuando isLiveDatabase es true y hay 0 filas", () => {
      const cargarCobrosSpy = vi.fn().mockResolvedValue(undefined);
      useCobrosStore.setState({ cargarCobros: cargarCobrosSpy, isLiveMode: true, cobros: [] });
      const alumno = makeAlumno(ALU_1, "Ana Real", "ana@real.local");
      useCoachStudioStore.setState({
        alumnos: [alumno],
        planes: [],
        dias: [],
        ejerciciosEnRutina: [],
        ejercicios: [],
        contrataciones: [],
        alumnoActividades: [],
        filtroActividad: "FUNCIONAL",
        isLiveDatabase: true,
      });

      const ui = render(
        <CoachStudioView
          initialDataset={{
            alumnos: [alumno],
            planes: [],
            dias: [],
            ejerciciosEnRutina: [],
            ejercicios: [],
            alumnoActividades: [],
            contrataciones: [],
            planesMembresia: [],
            cobros: [],
          }}
        />,
      );

      expect(cargarCobrosSpy).not.toHaveBeenCalled();
      // La modalidad se filtra en Alumnos: `filtroActividad` (Métricas y Cobros) no recorta Inicio, y las 0 filas
      // de actividades reales no se completan con las de DEMO_*.
      const fila = ui.container.querySelector("tbody tr")!;
      expect(fila.textContent).toContain("Ana Real");
      expect(fila.textContent).not.toMatch(/Funcional|Boxeo|Rutina online/);
      expect(ui.container.textContent).toContain("Mostrando 1 de 1");
    });

    it("ModalAsignarPlan e InviteStudentModal bloquean doble clic / doble submit mientras asignar_suscripcion_y_cobro está en curso", async () => {
      let resolverModal!: () => void;
      const onConfirmarSpy = vi.fn(
        () =>
          new Promise<void>((res) => {
            resolverModal = res;
          }),
      );

      const uiModal = render(
        <ModalAsignarPlan
          abierto={true}
          onCerrar={vi.fn()}
          alumnoId={ALU_1}
          alumnoNombre="Ana Real"
          planesDisponibles={[
            {
              id: PLAN_BOX_ID,
              nombre: "Boxeo 2x",
              limite_semanal: 2,
              cantidad_actividades: 1,
              duracion_meses: 1,
              precio: 22000,
              activo: true,
              actividad_tipo: "BOXEO",
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ]}
          tienePlanesActivos={true}
          onConfirmar={onConfirmarSpy}
        />,
      );

      const formModal = uiModal.container.querySelector("form") as any;
      const btnSubmitModal = uiModal.getByTestId("btn-confirmar-asignar-plan") as HTMLButtonElement;
      expect(btnSubmitModal.disabled).toBe(false);

      const p1 = formModal.__reactProps.onSubmit({ preventDefault: () => {} });
      // Segundo submit inmediato mientras la promesa sigue pendiente
      const p2 = formModal.__reactProps.onSubmit({ preventDefault: () => {} });

      expect(onConfirmarSpy).toHaveBeenCalledTimes(1);
      // Esperar un microtask para que React aplique guardando=true al DOM
      await Promise.resolve();
      const btnDespues = uiModal.getByTestId("btn-confirmar-asignar-plan") as HTMLButtonElement;
      expect(btnDespues.disabled).toBe(true);

      resolverModal();
      await Promise.all([p1, p2]);

      // InviteStudentModal: doble submit bloqueado mientras asignar_suscripcion_y_cobro está en curso
      useCobrosStore.setState({
        isLiveMode: true,
        planes: [
          {
            id: PLAN_FUNC_ID,
            nombre: "Funcional 2x",
            limite_semanal: 2,
            cantidad_actividades: 1,
            duracion_meses: 1,
            precio: 25000,
            activo: true,
            actividad_tipo: "FUNCIONAL",
            created_at: "2026-11-01T10:00:00Z",
            updated_at: "2026-11-01T10:00:00Z",
          },
        ],
      });

      const uiInvite = render(
        <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
      );
      const emailInput = uiInvite.getByTestId("alta-email") as HTMLInputElement;
      fireEvent.change(emailInput, { target: { value: "nuevo@test.local" } });

      let resolverAlta!: () => void;
      const invokeSpy = vi.fn(
        () =>
          new Promise<any>((res) => {
            resolverAlta = () =>
              res({
                data: {
                  alumno_id: ALU_1,
                  email: "nuevo@test.local",
                  password_temporal: "Temp1234!",
                  email_enviado: false,
                  mensaje: "ok",
                },
                error: null,
              });
          }),
      );
      const rpcSpy = vi.fn().mockResolvedValue({
        data: [
          {
            contratacion_id: "66666666-6666-4666-8666-666666666669",
            cobro_id: "55555555-5555-4555-8555-555555555559",
            pago_id: null,
            estado_cobro: "PENDIENTE",
            monto: 25000,
            concepto: "Funcional 2x",
          },
        ],
        error: null,
      });
      vi.spyOn(supabaseBrowser, "createClient").mockReturnValue({
        functions: { invoke: invokeSpy },
        from: vi.fn().mockReturnValue({
          update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
          upsert: vi.fn().mockResolvedValue({ error: null }),
          select: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: [], error: null }),
            then: (resolve: (v: any) => void) => resolve({ data: [], error: null }),
          }),
        }),
        rpc: rpcSpy,
        auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: COACH_ID } }, error: null }) },
      } as any);

      const formInvite = uiInvite.container.querySelector("form") as any;
      expect((uiInvite.getByTestId("invite-student-submit") as HTMLButtonElement).disabled).toBe(false);

      const inv1 = formInvite.__reactProps.onSubmit({ preventDefault: () => {} });
      const inv2 = formInvite.__reactProps.onSubmit({ preventDefault: () => {} });

      expect(invokeSpy).toHaveBeenCalledTimes(1);
      await Promise.resolve();
      expect((uiInvite.getByTestId("invite-student-submit") as HTMLButtonElement).disabled).toBe(true);

      resolverAlta();
      await Promise.all([inv1, inv2]);
      // GOZS-1656 (OPT-08): el alta también llama a `actualizar_perfil_alumno`; el cobro sale una sola vez.
      expect(rpcSpy.mock.calls.filter((c: unknown[]) => c[0] === "asignar_suscripcion_y_cobro")).toHaveLength(1);
      expect(rpcSpy).toHaveBeenCalledWith(
        "asignar_suscripcion_y_cobro",
        expect.objectContaining({
          p_alumno_id: ALU_1,
          p_monto: 25000,
          p_pagado: false,
        }),
      );
    });

    it("GIVEN un alumno con Funcional pago WHEN se agrega Boxeo adicional con monto editado ($10.000) como Pendiente THEN invoca asignar_suscripcion_y_cobro y aparece en /studio/cobros", async () => {
      const alumno = makeAlumno(ALU_1, "Ana Real", "ana@real.local");
      useCoachStudioStore.setState({
        alumnos: [alumno],
        contrataciones: [
          {
            id: "66666666-6666-4666-8666-666666666661",
            alumno_id: ALU_1,
            plan_membresia_id: PLAN_FUNC_ID,
            actividad: "FUNCIONAL",
            tipo_servicio: "PRESENCIAL",
            precio_pactado: 25000,
            estado: "VIGENTE",
            dia_vencimiento: 10,
            dias_aviso_previo: 5,
            fecha_inicio: "2026-11-01",
            fecha_fin: "2026-12-01",
            created_at: "2026-11-01T10:00:00Z",
            updated_at: "2026-11-01T10:00:00Z",
          },
        ],
        isLiveDatabase: true,
      });

      useCobrosStore.setState({
        isLiveMode: true,
        planes: [
          {
            id: PLAN_BOX_ID,
            nombre: "Boxeo 2x",
            limite_semanal: 2,
            cantidad_actividades: 1,
            duracion_meses: 1,
            precio: 22000,
            activo: true,
            actividad_tipo: "BOXEO",
            created_at: "2026-11-01T10:00:00Z",
            updated_at: "2026-11-01T10:00:00Z",
          },
        ],
        cobros: [
          {
            id: "55555555-5555-4555-8555-555555555551",
            alumnoId: ALU_1,
            alumnoNombre: "Ana Real",
            alumnoEmail: "ana@real.local",
            alumnoTelefono: null,
            contratacionId: "66666666-6666-4666-8666-666666666661",
            planId: PLAN_FUNC_ID,
            servicioNombre: "Funcional 2x",
            actividad: "FUNCIONAL",
            monto: 25000,
            montoLista: 25000,
            diaVencimiento: 10,
            fechaVencimiento: "2026-12-01",
            estado: "PAGADO",
          },
        ],
      });

      vi.spyOn(supabase.auth, "getUser").mockResolvedValue({
        data: { user: { id: COACH_ID } as any },
        error: null,
      });

      const rpcSpy = vi.spyOn(supabase, "rpc").mockImplementation((async (fn: string) => {
        if (fn === "asignar_suscripcion_y_cobro") {
          return {
            data: [
              {
                contratacion_id: "66666666-6666-4666-8666-666666666662",
                cobro_id: "55555555-5555-4555-8555-555555555552",
                pago_id: null,
                estado_cobro: "PENDIENTE",
                monto: 10000,
                concepto: "Boxeo (adicional)",
              },
            ],
            error: null,
          };
        }
        return {
          data: {
            id: "55555555-5555-4555-8555-555555555552",
            estado: "PAGADO",
            monto: 10000,
            fecha_vencimiento: "2026-12-01",
            notas: "Pago adicional",
          },
          error: null,
        };
      }) as any);

      await useCoachStudioStore.getState().vincularPlanMembresiaAlumno({
        alumnoId: ALU_1,
        planId: PLAN_BOX_ID,
        actividad: "BOXEO",
        monto: 10000,
        pagado: false,
        esAdicional: true,
        concepto: "Boxeo (adicional)",
        notas: "Diferencia mitad de mes",
      });

      expect(rpcSpy).toHaveBeenCalledWith(
        "asignar_suscripcion_y_cobro",
        expect.objectContaining({
          p_alumno_id: ALU_1,
          p_plan_id: PLAN_BOX_ID,
          p_actividad: "BOXEO",
          p_monto: 10000,
          p_pagado: false,
          p_es_adicional: true,
          p_concepto: "Boxeo (adicional)",
          p_nota: "Diferencia mitad de mes",
        }),
      );

      // Ambas filas aparecen en /studio/cobros (sin colapsar el adicional!)
      const cobrosActuales = useCobrosStore.getState().cobros;
      expect(ultimaSuscripcionPorContrato(cobrosActuales)).toHaveLength(2);

      const htmlCobros = renderToStaticMarkup(<CobrosPanel />);
      expect(htmlCobros).toContain("Boxeo (adicional)");
      expect(htmlCobros).toContain("$10.000");
      expect(htmlCobros).toContain("Por vencer");

      // Confirmar el pago via registrarPago RPC
      await useCobrosStore.getState().registrarPago({
        contratacionId: "66666666-6666-4666-8666-666666666662",
        monto: 10000,
        medioPago: "EFECTIVO",
        notas: "Pago adicional",
      });

      expect(rpcSpy).toHaveBeenCalledWith("registrar_pago", {
        p_cobro_id: "55555555-5555-4555-8555-555555555552",
        p_monto: 10000,
        p_metodo: "EFECTIVO",
        p_nota: "Pago adicional",
      });
    });

    it("registrarPago actualiza únicamente el cobro pagado (c.id === item.id) sin alterar otros meses con igual contratacionId", async () => {
      useCobrosStore.setState({
        isLiveMode: false,
        cobros: [
          {
            id: "cobro-nov",
            alumnoId: ALU_1,
            alumnoNombre: "Ana Real",
            alumnoEmail: "ana@real.local",
            alumnoTelefono: null,
            contratacionId: "cont-compartido",
            servicioNombre: "Funcional 2x",
            actividad: "FUNCIONAL",
            monto: 25000,
            diaVencimiento: 10,
            fechaVencimiento: "2026-11-10",
            estado: "PENDIENTE",
          },
          {
            id: "cobro-dic",
            alumnoId: ALU_1,
            alumnoNombre: "Ana Real",
            alumnoEmail: "ana@real.local",
            alumnoTelefono: null,
            contratacionId: "cont-compartido",
            servicioNombre: "Funcional 2x",
            actividad: "FUNCIONAL",
            monto: 25000,
            diaVencimiento: 10,
            fechaVencimiento: "2026-12-10",
            estado: "PENDIENTE",
          },
        ],
      });

      await useCobrosStore.getState().registrarPago({
        contratacionId: "cobro-nov",
        monto: 25000,
        medioPago: "TRANSFERENCIA",
      });

      const actualizados = useCobrosStore.getState().cobros;
      expect(actualizados.find((c) => c.id === "cobro-nov")?.estado).toBe("PAGADO");
      expect(actualizados.find((c) => c.id === "cobro-dic")?.estado).toBe("PENDIENTE");
    });

    it("ModalAsignarPlan e InviteStudentModal prellenan desde planes reales y dejan monto vacío + submit bloqueado cuando no hay plan", () => {
      const htmlModalConPlan = renderToStaticMarkup(
        <ModalAsignarPlan
          abierto={true}
          onCerrar={vi.fn()}
          alumnoId={ALU_1}
          alumnoNombre="Ana Real"
          planesDisponibles={[
            {
              id: PLAN_BOX_ID,
              nombre: "Boxeo 2x",
              limite_semanal: 2,
              cantidad_actividades: 1,
              duracion_meses: 1,
              precio: 22000,
              activo: true,
              actividad_tipo: "BOXEO",
              created_at: "2026-11-01T10:00:00Z",
              updated_at: "2026-11-01T10:00:00Z",
            },
          ]}
          tienePlanesActivos={true}
          onConfirmar={vi.fn()}
        />,
      );

      expect(htmlModalConPlan).toContain('data-testid="input-asignar-monto"');
      expect(htmlModalConPlan).toContain('value="22000"');
      expect(htmlModalConPlan).toContain('data-testid="toggle-asignar-pendiente"');
      expect(htmlModalConPlan).toContain('data-testid="toggle-asignar-pago"');
      expect(htmlModalConPlan).toContain("Por cobrar");
      expect(htmlModalConPlan).toContain(">Pagó<");

      // Sin planes reales -> input vacío y botón confirmar deshabilitado (cero precios inventados)
      const htmlModalSinPlan = renderToStaticMarkup(
        <ModalAsignarPlan
          abierto={true}
          onCerrar={vi.fn()}
          alumnoId={ALU_1}
          alumnoNombre="Ana Real"
          planesDisponibles={[]}
          tienePlanesActivos={false}
          onConfirmar={vi.fn()}
        />,
      );
      expect(htmlModalSinPlan).toContain('data-testid="input-asignar-monto"');
      expect(htmlModalSinPlan).toContain('value=""');
      expect(htmlModalSinPlan).toMatch(/disabled=""[^>]*data-testid="btn-confirmar-asignar-plan"|data-testid="btn-confirmar-asignar-plan"[^>]*disabled=""/);
      expect(htmlModalSinPlan).not.toContain("25000");
      expect(htmlModalSinPlan).not.toContain("30000");
      expect(htmlModalSinPlan).not.toContain("40000");

      useCobrosStore.setState({ planes: [], isLiveMode: true });
      const htmlInviteSinPlanes = renderToStaticMarkup(
        <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
      );
      expect(htmlInviteSinPlanes).toContain("Por cobrar");
      expect(htmlInviteSinPlanes).toContain("Pagó");
      expect(htmlInviteSinPlanes).toContain('data-testid="alta-monto-suscripcion"');
      expect(htmlInviteSinPlanes).toContain('value=""');
      expect(htmlInviteSinPlanes).not.toContain("25000");
      expect(htmlInviteSinPlanes).not.toContain("40000");

      const inviteCode = fs.readFileSync(
        path.resolve(__dirname, "../components/coach/invite-student-modal.tsx"),
        "utf-8",
      );
      expect(inviteCode).not.toContain("PENDIENTE_PAGO");
      expect(inviteCode).not.toContain("supabase as any");
      expect(inviteCode).toContain("asignarSuscripcionYCobro");
    });
  });

  describe("3. Labels monocromáticos sin color (B, F, P) en Dashboard y Ficha", () => {
    it("derivarLabelsActividadAlumno devuelve B, F, P solo de fuentes reales y nunca adivina si el plan no está resuelto", () => {
      const acts: AlumnoActividad[] = [
        {
          id: "aa-1",
          alumno_id: ALU_1,
          actividad: "BOXEO",
          veces_por_semana: 2,
          pase_libre: false,
          sin_dias_fijos: false,
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T10:00:00Z",
        },
      ];
      const planes: PlanEntrenamiento[] = [
        {
          id: "plan-r1",
          alumno_id: ALU_1,
          nombre: "Fuerza Base",
          estado: "ACTIVO",
          profesor_id: COACH_ID,
          fecha_inicio: "2026-11-01",
          fecha_fin: "2026-12-01",
          comentarios: null,
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T10:00:00Z",
        },
      ];

      const labelsBP = derivarLabelsActividadAlumno({
        alumnoId: ALU_1,
        alumnoActividades: acts,
        contrataciones: [],
        planes,
      });
      expect(labelsBP.map((l) => l.codigo)).toEqual(["B", "P"]);

      const labelsVacio = derivarLabelsActividadAlumno({
        alumnoId: ALU_2,
        alumnoActividades: acts,
        contrataciones: [],
        planes,
      });
      expect(labelsVacio).toEqual([]);

      const contratacionesPaseLibre: Contratacion[] = [
        {
          id: "c-libre",
          alumno_id: ALU_2,
          plan_membresia_id: PLAN_LIBRE_ID,
          actividad: null,
          tipo_servicio: "PRESENCIAL",
          precio_pactado: 40000,
          estado: "VIGENTE",
          dia_vencimiento: 10,
          dias_aviso_previo: 5,
          fecha_inicio: "2026-11-01",
          fecha_fin: "2026-12-01",
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T10:00:00Z",
        },
      ];

      // Sin planesMembresia resueltos y con actividad: null -> NO adivina B ni F
      const labelsPlanDesconocido = derivarLabelsActividadAlumno({
        alumnoId: ALU_2,
        alumnoActividades: [],
        contrataciones: contratacionesPaseLibre,
        planes: [],
        planesMembresia: [],
      });
      expect(labelsPlanDesconocido).toEqual([]);

      // Con planMembresia resuelto (cantidad_actividades = 2) -> B, F, P
      const planesMembresiaReales: PlanMembresia[] = [
        {
          id: PLAN_LIBRE_ID,
          nombre: "Pase Libre",
          limite_semanal: null,
          cantidad_actividades: 2,
          duracion_meses: 1,
          precio: 40000,
          activo: true,
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T10:00:00Z",
        },
      ];
      const labelsBFP = derivarLabelsActividadAlumno({
        alumnoId: ALU_2,
        alumnoActividades: [],
        contrataciones: contratacionesPaseLibre,
        planes: [{ ...planes[0]!, alumno_id: ALU_2 }],
        planesMembresia: planesMembresiaReales,
      });
      expect(labelsBFP.map((l) => l.codigo)).toEqual(["B", "F", "P"]);
    });

    it("ActivityLabels renderiza badges neutros sin color y aparece en Dashboard y Ficha del Alumno", () => {
      const alumno = makeAlumno(ALU_1, "Lucas Boxeo", "lucas@test.local");
      const acts: AlumnoActividad[] = [
        {
          id: "aa-box",
          alumno_id: ALU_1,
          actividad: "BOXEO",
          veces_por_semana: 2,
          pase_libre: false,
          sin_dias_fijos: false,
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T10:00:00Z",
        },
      ];
      const rutina: PlanEntrenamiento = {
        id: "plan-r1",
        alumno_id: ALU_1,
        nombre: "Boxeo Fuerza",
        estado: "ACTIVO",
        profesor_id: COACH_ID,
        fecha_inicio: "2026-11-01",
        fecha_fin: "2026-12-01",
        comentarios: null,
        created_at: "2026-11-01T10:00:00Z",
        updated_at: "2026-11-01T10:00:00Z",
      };

      const htmlLabels = renderToStaticMarkup(
        <ActivityLabels
          labels={[
            { codigo: "B", titulo: "Boxeo" },
            { codigo: "P", titulo: "Rutina online" },
          ]}
        />,
      );
      expect(htmlLabels.replace(/<[^>]+>/g, "")).toBe("Boxeo · Rutina online");
      expect(htmlLabels).toContain("text-muted-foreground");
      expect(htmlLabels).not.toMatch(/bg-(emerald|amber|rose|cyan|blue|green|red)-/);
      expect(htmlLabels).toContain('data-testid="activity-label-B"');
      expect(htmlLabels).toContain('data-testid="activity-label-P"');

      // Dashboard
      const htmlDashboard = renderToStaticMarkup(
        <CoachStudioView
          initialDataset={{
            alumnos: [alumno],
            planes: [rutina],
            dias: [],
            ejerciciosEnRutina: [],
            ejercicios: [],
            alumnoActividades: acts,
            contrataciones: [],
            planesMembresia: [],
            cobros: [],
          }}
        />,
      );
      expect(htmlDashboard).toContain('data-testid="activity-label-B"');
      expect(htmlDashboard).toContain('data-testid="activity-label-P"');
      expect(htmlDashboard).not.toContain('data-testid="activity-label-F"');

      // Ficha del Alumno
      useCoachStudioStore.setState({ alumnoActividades: acts, contrataciones: [] });
      const htmlFicha = renderToStaticMarkup(
        <StudentDetail
          alumno={alumno}
          activeTab="rutina_actual"
          onTabChange={vi.fn()}
          onBack={vi.fn()}
          rutinaActiva={rutina}
          historialPlanes={[rutina]}
          dias={[]}
          ejerciciosEnRutina={[]}
          ejerciciosCatalogo={[]}
          onOpenHistoricalLoads={vi.fn()}
          onClonarUltimaRutina={vi.fn().mockResolvedValue(null)}
          isOffline={false}
        />,
      );
      expect(htmlFicha).toContain('data-testid="activity-label-B"');
      expect(htmlFicha).toContain('data-testid="activity-label-P"');
      expect(htmlFicha).not.toContain('data-testid="activity-label-F"');
    });
  });
});
