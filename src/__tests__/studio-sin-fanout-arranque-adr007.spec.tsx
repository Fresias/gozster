/**
 * ADR-007 T01 (GOZS-1538) · Escenario Trampa (commit `test:` primero).
 *
 * Verifica que el arranque de `/studio` (`cargarDatosStudio()`) consolida las 4
 * llamadas HTTPS paralelas anteriores (`rest:perfiles`, `rpc:obtener_dataset_studio`,
 * `rpc:vista_alumnos`, `rpc:contar_alumnos`) en exactamente 1 llamada RPC
 * (`bootstrap_studio`) incluso cuando el JWT no trae `app_metadata.rol`, preservando
 * los contratos reales de `DatosStudio`, `LiveSupabaseDataset` y `SemillaDirectorio`.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILTRO_INICIAL_DIRECTORIO, VISTA_ALUMNOS_LIMITE } from "@/services/vista-alumnos-service";

const COACH_ID = "00000000-0000-4000-8000-00000000c0ac";
const ALUMNO_ID = "11111111-1111-4111-8111-111111111101";

interface RpcLlamada {
  nombre: string;
  args: Record<string, unknown> | undefined;
}

const estado = vi.hoisted(() => ({
  claimsAppMetadata: {} as Record<string, unknown>,
  tablasConsultadas: [] as string[],
  rpcsInvocadas: [] as RpcLlamada[],
  respuestaBootstrap: null as { data: unknown; error: { message: string } | null } | null,
}));

function payloadSyncBase(overrides?: Partial<{
  rol: string;
  nombre_completo: string;
  acceso_financiero: boolean;
  directorio_p1: { filas: unknown[]; siguiente: unknown } | null;
  contadores: Record<string, number> | null;
}>) {
  const filaAlumno = {
    id: ALUMNO_ID,
    email: "ana@test.dev",
    nombre_completo: "Ana García",
    rol: "ALUMNO",
    estado_membresia: "ACTIVA",
    profesor_asignado_id: COACH_ID,
    profesor_apoyo_id: null,
    apoyo_acceso_financiero: false,
    acceso_financiero: false,
    fecha_baja: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-10T10:00:00Z",
    telefono: null,
    fecha_vencimiento_cuota: null,
    ultimo_entreno_at: "2026-12-14T10:00:00Z",
    estado_cuenta: "ACTIVO",
    nivel_vista_alumno: null,
    peso_corporal_kg: null,
    sexo: null,
    nombre_preferido: null,
    plan_activo: { id: "plan-1", nombre: "Fuerza Base" },
    cuota: "AL_DIA",
    actividades: ["FUNCIONAL"],
  };

  return {
    sin_cambios: false,
    versiones: {
      perfil: "v-p",
      staff: "v-s",
      planes_membresia: "v-pm",
      directorio: "v-d",
      catalogo: "v-c",
    },
    bloques: {
      perfil: {
        user_id: COACH_ID,
        rol: overrides?.rol ?? "ADMIN",
        nombre_completo: overrides?.nombre_completo ?? "Coach Unico Viaje",
        acceso_financiero: overrides?.acceso_financiero ?? true,
      },
      staff: overrides?.rol === "ALUMNO" ? undefined : [{ id: COACH_ID, nombre_completo: "Coach Unico Viaje" }],
      planes_membresia: [{ id: "pm-1", nombre: "Mensual", precio: 50000, activo: true }],
      directorio_p1:
        overrides && "directorio_p1" in overrides
          ? overrides.directorio_p1
          : { filas: [filaAlumno], siguiente: null },
      contadores:
        overrides && "contadores" in overrides
          ? overrides.contadores
          : {
              todos: 1,
              activos: 1,
              nuevos: 1,
              al_dia: 1,
              pendiente: 0,
              debe: 0,
              inactivos: 0,
              baja: 0,
            },
    },
  };
}

const supabaseMock = vi.hoisted(() => ({
  auth: {
    getClaims: async () => ({
      data: { claims: { sub: COACH_ID, app_metadata: estado.claimsAppMetadata } },
      error: null,
    }),
    getUser: async () => ({
      data: { user: { id: COACH_ID, app_metadata: estado.claimsAppMetadata } },
      error: null,
    }),
  },
  from: (tabla: string) => {
    estado.tablasConsultadas.push(tabla);
    const chain: Record<string, unknown> = {};
    const fn = () => chain;
    chain.select = fn;
    chain.eq = fn;
    chain.or = fn;
    chain.in = fn;
    chain.order = fn;
    chain.maybeSingle = async () => ({
      data: { rol: "ENTRENADOR", nombre_completo: "Coach Fallback" },
      error: null,
    });
    chain.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
    return chain;
  },
  rpc: async (nombre: string, args?: Record<string, unknown>) => {
    estado.rpcsInvocadas.push({ nombre, args });
    if (nombre === "sync_studio") {
      return estado.respuestaBootstrap ?? { data: payloadSyncBase(), error: null };
    }
    return { data: null, error: { message: `RPC inesperada en arranque: ${nombre}` } };
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => supabaseMock,
}));

import { syncStudioDesdeSupabase } from "@/services/alumnos-service";
import { armarSemillaDirectorio } from "@/services/vista-alumnos-service";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import type { DatosStudio } from "@/components/coach/studio-datos";
import { olvidarSyncStudioUnificado } from "@/lib/sync-studio-unificado";

async function cargarDatosStudio(): Promise<DatosStudio> {
  const { userId, rolClaim } = await resolverIdentidadStudio(supabaseMock as any);
  const sync = await syncStudioDesdeSupabase(supabaseMock as any, {
    versiones: null,
    currentUserId: userId,
    currentUserRol: rolClaim,
  });
  const resolvedUserId = sync.userId || userId;
  const userRole = sync.userRole || rolClaim || "ENTRENADOR";
  const semillaDirectorio =
    !sync.ok || userRole.toUpperCase() === "ALUMNO"
      ? null
      : armarSemillaDirectorio(resolvedUserId, sync.directorioP1, sync.contadores);
  return {
    userRole,
    coachName: sync.coachName,
    userId: resolvedUserId,
    dataset: sync.dataset,
    semillaDirectorio,
  };
}

describe("ADR-007 T01/T05b (GOZS-1538 / GOZS-1543) · Arranque /studio sin fan-out vía sync_studio", () => {
  beforeEach(() => {
    // GOZS-1664: el unificador guarda la última respuesta por cliente; cada test arranca limpio.
    olvidarSyncStudioUnificado();
    estado.claimsAppMetadata = {};
    estado.tablasConsultadas = [];
    estado.rpcsInvocadas = [];
    estado.respuestaBootstrap = null;
  });

  it("TRAMPA · dispara exactamente 1 RPC (sync_studio) y 0 llamadas a perfiles aunque falte app_metadata.rol en el JWT", async () => {
    estado.claimsAppMetadata = {};
    estado.respuestaBootstrap = { data: payloadSyncBase(), error: null };

    const res = await cargarDatosStudio();

    expect(estado.rpcsInvocadas).toEqual([
      {
        nombre: "sync_studio",
        args: { p_versiones: null },
      },
    ]);
    expect(estado.tablasConsultadas).toEqual([]);

    expect(res.userId).toBe(COACH_ID);
    expect(res.userRole).toBe("ADMIN");
    expect(res.coachName).toBe("Coach Unico Viaje");

    // Contrato LiveSupabaseDataset en camelCase preservado (núcleo liviano sin cobros ni rutinas).
    expect(res.dataset.datasetError).toBeNull();
    expect(res.dataset.planesError).toBeNull();
    expect(res.dataset.arbolRutinasPendiente).toBe(true);
    expect(res.dataset.planesPendientes).toBe(true);
    expect(res.dataset.catalogoPendiente).toBe(true);
    expect(res.dataset.accesoFinanciero).toBe(true);
    expect(res.dataset.currentUserId).toBe(COACH_ID);
    expect(res.dataset.currentUserRol).toBe("ADMIN");
    expect(res.dataset.alumnos).toHaveLength(1);
    expect(res.dataset.planes).toEqual([]);
    expect(res.dataset.alumnoActividades).toEqual([]);
    expect(res.dataset.contrataciones).toEqual([]);
    expect(res.dataset.planesMembresia).toHaveLength(1);
    expect(res.dataset.cobros).toBeUndefined();
    expect(res.dataset.estadosAlumno).toBeUndefined();
    expect(res.dataset.entrenadoresStaff).toHaveLength(1);

    // Contrato real de semillaDirectorio: filas/siguiente + 8 claves de ConteoDirectorio.
    expect(res.semillaDirectorio).not.toBeNull();
    expect(res.semillaDirectorio?.userId).toBe(COACH_ID);
    expect(res.semillaDirectorio?.filtro).toEqual({ pestana: "activos" });
    expect(res.semillaDirectorio?.pagina).toEqual({
      filas: [expect.objectContaining({ id: ALUMNO_ID, nombre_completo: "Ana García" })],
      siguiente: null,
    });
    expect(res.semillaDirectorio?.conteo).toEqual({
      todos: 1,
      activos: 1,
      nuevos: 1,
      al_dia: 1,
      pendiente: 0,
      debe: 0,
      inactivos: 0,
      baja: 0,
    });
  });

  it("pobla coachName, userRole, directorio_p1 (con cursor siguiente) y las 8 claves de contadores con JWT que sí trae rol", async () => {
    estado.claimsAppMetadata = { rol: "ENTRENADOR" };
    const siguienteCursor = { orden: "nombre" as const, nombre: "Zoe", id: "11111111-1111-4111-8111-111111111150" };
    const base = payloadSyncBase();
    estado.respuestaBootstrap = {
      data: payloadSyncBase({
        rol: "ENTRENADOR",
        nombre_completo: "Gonzalo Salas",
        acceso_financiero: false,
        directorio_p1: {
          filas: base.bloques.directorio_p1!.filas,
          siguiente: siguienteCursor,
        },
        contadores: {
          todos: 62,
          activos: 62,
          nuevos: 8,
          al_dia: 0,
          pendiente: 0,
          debe: 0,
          inactivos: 5,
          baja: 3,
        },
      }),
      error: null,
    };

    const res = await cargarDatosStudio();

    expect(estado.rpcsInvocadas.map((r) => r.nombre)).toEqual(["sync_studio"]);
    expect(estado.tablasConsultadas).toEqual([]);
    expect(res.userRole).toBe("ENTRENADOR");
    expect(res.coachName).toBe("Gonzalo Salas");
    expect(res.dataset.accesoFinanciero).toBe(false);
    expect(res.semillaDirectorio?.pagina.siguiente).toEqual(siguienteCursor);
    expect(Object.keys(res.semillaDirectorio?.conteo ?? {}).sort()).toEqual([
      "activos",
      "al_dia",
      "baja",
      "debe",
      "inactivos",
      "nuevos",
      "pendiente",
      "todos",
    ]);
  });

  it("cuando el rol efectivo es ALUMNO devuelve semillaDirectorio = null sin consultas paralelas", async () => {
    estado.claimsAppMetadata = { rol: "ALUMNO" };
    estado.respuestaBootstrap = {
      data: payloadSyncBase({
        rol: "ALUMNO",
        nombre_completo: "Ana Alumna",
        acceso_financiero: false,
        directorio_p1: null,
        contadores: null,
      }),
      error: null,
    };

    const res = await cargarDatosStudio();

    expect(estado.rpcsInvocadas.map((r) => r.nombre)).toEqual(["sync_studio"]);
    expect(estado.tablasConsultadas).toEqual([]);
    expect(res.userRole).toBe("ALUMNO");
    expect(res.coachName).toBe("Ana Alumna");
    expect(res.semillaDirectorio).toBeNull();
  });

  it("ante error de sync_studio informa datasetError sin disparar fan-out de respaldo", async () => {
    estado.claimsAppMetadata = { rol: "ENTRENADOR" };
    estado.respuestaBootstrap = { data: null, error: { message: "statement timeout" } };

    const res = await cargarDatosStudio();

    expect(estado.rpcsInvocadas.map((r) => r.nombre)).toEqual(["sync_studio"]);
    expect(estado.tablasConsultadas).toEqual([]);
    expect(res.userRole).toBe("ENTRENADOR");
    expect(res.dataset.datasetError).toBe("No se pudieron cargar los alumnos.");
    expect(res.semillaDirectorio).toBeNull();
  });
});
