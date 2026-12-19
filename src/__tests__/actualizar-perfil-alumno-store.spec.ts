import { beforeEach, describe, expect, it, vi } from "vitest";

// GOZS-1656 (OPT-08): la ficha guarda perfil, actividades y arancel con 1 RPC y aplica lo que
// devuelve la base (ids y updated_at reales), en vez de 4 escrituras en serie sin transacción.

const h = vi.hoisted(() => ({
  rpc: null as null | ((nombre: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>),
  from: [] as string[],
}));
vi.mock("@/lib/supabase/perezoso", () => {
  const cliente = {
    rpc: (nombre: string, args: Record<string, unknown>) => h.rpc!(nombre, args),
    from: (tabla: string) => {
      h.from.push(tabla);
      throw new Error(`escritura directa a ${tabla}`);
    },
  };
  return {
    supabaseSiCargado: () => cliente,
    obtenerSupabase: async () => cliente,
    clienteNavegadorSiCargado: () => cliente,
    obtenerClienteNavegador: async () => cliente,
  };
});

import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { AlumnoActividad, Contratacion, Perfil } from "@/types/database.types";

const ALUMNO = "16560000-0000-4000-8000-0000000000a1";
const CONTRATO = "16560000-0000-4000-8000-0000000000c1";
const ACT_REAL = "16560000-0000-4000-8000-0000000000d1";

const alumno = { id: ALUMNO, nombre_completo: "Ana", telefono: null, rol: "ALUMNO" } as unknown as Perfil;
const actividadPrevia = {
  id: "16560000-0000-4000-8000-0000000000d0",
  alumno_id: ALUMNO,
  actividad: "BOXEO",
  veces_por_semana: 2,
  pase_libre: false,
  sin_dias_fijos: false,
  created_at: "2026-12-01T00:00:00Z",
  updated_at: "2026-12-01T00:00:00Z",
} as AlumnoActividad;
const contrato = { id: CONTRATO, alumno_id: ALUMNO, precio_pactado: 20000 } as unknown as Contratacion;

const cambios = {
  perfil: { nombre_completo: "Ana Editada" },
  actividades: [{ actividad: "FUNCIONAL" as const, veces_por_semana: 3, pase_libre: false, sin_dias_fijos: false }],
  arancel: { contratacionId: CONTRATO, precio: 25000 },
};

describe("GOZS-1656 · actualizarPerfilAlumno con 1 RPC", () => {
  beforeEach(() => {
    h.from = [];
    useCoachStudioStore.setState({
      currentUserId: null,
      alumnos: [alumno],
      alumnoActividades: [actividadPrevia],
      contrataciones: [contrato],
      toast: null,
    });
  });

  it("GIVEN perfil, actividades y arancel WHEN guarda THEN hace 1 RPC, ninguna escritura directa, y aplica ids reales", async () => {
    const llamadas: Array<{ nombre: string; args: Record<string, unknown> }> = [];
    h.rpc = async (nombre, args) => {
      llamadas.push({ nombre, args });
      return {
        data: {
          perfil: { id: ALUMNO, nombre_completo: "Ana Editada", updated_at: "2026-12-19T10:00:00Z" },
          actividades: [
            { ...actividadPrevia, id: ACT_REAL, actividad: "FUNCIONAL", veces_por_semana: 3, updated_at: "2026-12-19T10:00:00Z" },
          ],
          contratacion: { id: CONTRATO, alumno_id: ALUMNO, precio_pactado: 25000, updated_at: "2026-12-19T10:00:00Z" },
        },
        error: null,
      };
    };

    const res = await useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO, cambios);

    expect(res).toEqual({ ok: true });
    expect(llamadas).toEqual([
      {
        nombre: "actualizar_perfil_alumno",
        args: {
          p_alumno_id: ALUMNO,
          p_cambios: {
            perfil: { nombre_completo: "Ana Editada" },
            actividades: cambios.actividades,
            arancel: { contratacion_id: CONTRATO, precio: 25000 },
          },
        },
      },
    ]);
    expect(h.from).toEqual([]);
    const st = useCoachStudioStore.getState();
    expect(st.alumnos[0]!.nombre_completo).toBe("Ana Editada");
    // El id real de la base reemplaza al provisorio `act-<alumno>-<actividad>`.
    expect(st.alumnoActividades.filter((a) => a.alumno_id === ALUMNO).map((a) => a.id)).toEqual([ACT_REAL]);
    expect(st.contrataciones[0]!.precio_pactado).toBe(25000);
    expect(st.toast?.type).toBe("success");
  });

  it("GIVEN el arancel no es editable WHEN la RPC responde 42501 THEN devuelve permiso y revierte perfil, actividades y arancel", async () => {
    h.rpc = async () => ({ data: null, error: { code: "42501", message: "No tienes permiso para cambiar el arancel" } });

    const res = await useCoachStudioStore.getState().actualizarPerfilAlumno(ALUMNO, cambios);

    expect(res).toMatchObject({ ok: false, error: "permiso" });
    const st = useCoachStudioStore.getState();
    expect(st.alumnos).toEqual([alumno]);
    expect(st.alumnoActividades).toEqual([actividadPrevia]);
    expect(st.contrataciones).toEqual([contrato]);
    expect(st.toast?.message).toContain("No tenés permiso");
  });
});
