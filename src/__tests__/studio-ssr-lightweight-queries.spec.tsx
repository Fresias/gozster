import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const serverClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => serverClient.current,
}));

vi.mock("@/lib/kpis-negocio", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/kpis-negocio")>();
  return {
    ...mod,
    obtenerKpisNegocio: vi.fn(async (_client: unknown, opts?: { rol?: string }) =>
      mod.crearKpisNegocioVacios(opts?.rol ?? "ENTRENADOR"),
    ),
  };
});

import {
  fetchAlumnosParaAgenda,
  fetchAlumnosYEjerciciosParaRanking,
  syncStudioDesdeSupabase,
} from "@/services/alumnos-service";
import { resolverIdentidadStudio } from "@/lib/supabase/studio-identity";
import CoachDashboardPage from "@/app/(coach)/studio/dashboard/page";
import StudioAgendaPage from "@/app/(coach)/studio/agenda/page";
import StudioRankingFuncionalPage from "@/app/(coach)/studio/ranking-funcional/page";
import { resolverPaginaServidor } from "@/__tests__/helpers/pagina-servidor";

// Las páginas server usan el runtime JSX automático; en vitest es clásico.
(globalThis as any).React = React;

interface QueryCall {
  table: string;
  select: string;
  filters: Array<{ op: string; args: unknown[] }>;
}

function crearMockSupabase(params: {
  userId?: string | null;
  rol?: "ENTRENADOR" | "ADMIN" | "ALUMNO" | null;
  appMetadataRol?: string;
  dataByTable?: Record<string, unknown[]>;
  errorByTable?: Record<string, { message: string }>;
}) {
  const calls: QueryCall[] = [];
  const getUser = vi.fn().mockResolvedValue({
    data: {
      user: params.userId
        ? {
            id: params.userId,
            ...(params.appMetadataRol ? { app_metadata: { rol: params.appMetadataRol } } : {}),
          }
        : null,
    },
    error: null,
  });
  const rpc = vi.fn().mockImplementation(async (nombre: string) => {
    if (nombre === "sync_studio") {
      return {
        data: {
          sin_cambios: false,
          versiones: { perfil: "v1", staff: "v1", planes_membresia: "v1", directorio: "v1", catalogo: "v1" },
          bloques: {
            perfil: {
              user_id: params.userId ?? null,
              rol: params.rol ?? "ENTRENADOR",
              nombre_completo: "Coach Test",
              acceso_financiero: false,
            },
            staff: [],
            planes_membresia: [],
            directorio_p1: { filas: params.dataByTable?.perfiles ?? [], siguiente: null },
            contadores: { todos: 0, activos: 0, nuevos: 0, al_dia: 0, pendiente: 0, debe: 0, inactivos: 0, baja: 0 },
          },
        },
        error: null,
      };
    }
    return { data: [], error: null };
  });

  const client = {
    auth: { getUser },
    rpc,
    from: vi.fn((table: string) => ({
      select: vi.fn((columns: string) => {
        const call: QueryCall = { table, select: columns, filters: [] };
        calls.push(call);

        const resolveData = () => {
          const tableErr = params.errorByTable?.[table];
          if (tableErr) {
            return { data: null, error: tableErr };
          }
          if (table === "perfiles" && (columns === "id, rol" || columns === "rol" || columns === "rol, nombre_completo")) {
            return {
              data: params.rol ? { id: params.userId, rol: params.rol, nombre_completo: "Coach Test" } : null,
              error: null,
            };
          }
          return { data: params.dataByTable?.[table] ?? [], error: null };
        };

        const builder: any = {
          eq: vi.fn((...args: unknown[]) => {
            call.filters.push({ op: "eq", args });
            return builder;
          }),
          or: vi.fn((...args: unknown[]) => {
            call.filters.push({ op: "or", args });
            return builder;
          }),
          in: vi.fn((...args: unknown[]) => {
            call.filters.push({ op: "in", args });
            return builder;
          }),
          ...Object.fromEntries(
            ["gte", "lte", "neq"].map((op) => [
              op,
              vi.fn((...args: unknown[]) => {
                call.filters.push({ op, args });
                return builder;
              }),
            ]),
          ),
          range: vi.fn(() => Promise.resolve(resolveData())),
          order: vi.fn(() => builder),
          maybeSingle: vi.fn(() => Promise.resolve(resolveData())),
          then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) =>
            Promise.resolve(resolveData()).then(resolve, reject),
        };

        return builder;
      }),
    })),
  } as any;

  return { client, calls, getUser, rpc };
}

const TABLAS_PROHIBIDAS_AGENDA_RANKING = [
  "cobros",
  "contrataciones",
  "dias_rutina",
  "ejercicios_en_rutina",
  "planes_entrenamiento",
  "planes_membresia",
  "alumno_actividades",
  "v_estado_alumno",
  "planes_compartidos",
];

describe("GOZS-1056: SSR liviano en Coach Studio y eliminación de auth.getUser() duplicado", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("syncStudioDesdeSupabase con { currentUserId, currentUserRol } NO llama auth.getUser() ni consulta perfiles", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";
    const aluId = "00000000-0000-4000-8000-0000000000a1";
    const { client, calls, getUser, rpc } = crearMockSupabase({
      userId: coachId,
      rol: "ENTRENADOR",
      dataByTable: {
        perfiles: [{ id: aluId, nombre_completo: "Ana", rol: "ALUMNO", profesor_asignado_id: coachId }],
      },
    });

    const sync = await syncStudioDesdeSupabase(client, {
      currentUserId: coachId,
      currentUserRol: "ENTRENADOR",
    });

    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("sync_studio", { p_versiones: null });
    expect(calls).toHaveLength(0);
    expect(sync.dataset.currentUserId).toBe(coachId);
    expect(sync.dataset.currentUserRol).toBe("ENTRENADOR");
    expect(sync.dataset.alumnos).toHaveLength(1);
  });

  it("fetchAlumnosParaAgenda solo consulta perfiles de alumnos (respeta scoping ENTRENADOR/ADMIN y omite las otras 12 queries)", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";
    const { client, calls, getUser, rpc } = crearMockSupabase({
      userId: coachId,
      rol: "ENTRENADOR",
      dataByTable: {
        perfiles: [{ id: "alu-1", nombre_completo: "Ana", rol: "ALUMNO", profesor_asignado_id: coachId }],
      },
    });

    const res = await fetchAlumnosParaAgenda(client, { userId: coachId, userRol: "ENTRENADOR" });

    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(res.datasetError).toBeNull();
    expect(res.alumnos).toHaveLength(1);
    expect(calls.map((c) => c.table)).toEqual(["perfiles"]);
    for (const prohibida of [...TABLAS_PROHIBIDAS_AGENDA_RANKING, "ejercicios"]) {
      expect(calls.some((c) => c.table === prohibida)).toBe(false);
    }
    expect(calls[0]?.filters).toContainEqual({
      op: "or",
      args: [`profesor_asignado_id.eq.${coachId},profesor_apoyo_id.eq.${coachId}`],
    });

    // Scoping ADMIN
    const adminMock = crearMockSupabase({
      userId: "admin-1",
      rol: "ADMIN",
      dataByTable: { perfiles: [{ id: "alu-2", nombre_completo: "Beto", rol: "ALUMNO" }] },
    });
    const resAdmin = await fetchAlumnosParaAgenda(adminMock.client, { userId: "admin-1", userRol: "ADMIN" });
    expect(resAdmin.alumnos).toHaveLength(1);
    expect(adminMock.calls[0]?.filters).toContainEqual({
      op: "or",
      args: ["rol.eq.ALUMNO,tambien_entrena.eq.true"],
    });
  });

  it("fetchAlumnosYEjerciciosParaRanking solo consulta perfiles + ejercicios y omite cobros, contrataciones, dias_rutina y ejercicios_en_rutina", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";
    const { client, calls, getUser, rpc } = crearMockSupabase({
      userId: coachId,
      rol: "ENTRENADOR",
      dataByTable: {
        perfiles: [{ id: "alu-1", nombre_completo: "Ana", rol: "ALUMNO", profesor_asignado_id: coachId }],
        ejercicios: [{ id: "ej-1", nombre: "Sentadilla" }],
      },
    });

    const res = await fetchAlumnosYEjerciciosParaRanking(client, {
      userId: coachId,
      userRol: "ENTRENADOR",
    });

    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(res.datasetError).toBeNull();
    expect(res.ejerciciosError).toBeNull();
    expect(res.alumnos).toHaveLength(1);
    expect(res.ejercicios).toHaveLength(1);
    expect(calls.map((c) => c.table).sort()).toEqual(["ejercicios", "perfiles"]);
    for (const prohibida of TABLAS_PROHIBIDAS_AGENDA_RANKING) {
      expect(calls.some((c) => c.table === prohibida)).toBe(false);
    }
  });

  it("fetchAlumnosYEjerciciosParaRanking expone datasetError/ejerciciosError ante fallos sin tragarlos", async () => {
    const { client } = crearMockSupabase({
      userId: "coach-1",
      rol: "ENTRENADOR",
      errorByTable: {
        perfiles: { message: "rls denied" },
        ejercicios: { message: "timeout" },
      },
    });

    const res = await fetchAlumnosYEjerciciosParaRanking(client, {
      userId: "coach-1",
      userRol: "ENTRENADOR",
    });
    expect(res.alumnos).toEqual([]);
    expect(res.ejercicios).toEqual([]);
    expect(res.datasetError).toBe("No se pudieron cargar los alumnos.");
    expect(res.ejerciciosError).toBe("No se pudo cargar la biblioteca de ejercicios.");
  });

  it("Datos de Studio (layout, GOZS-1299 / ADR-007 T05b) resuelven auth.getUser() una vez y sync_studio sin rest:perfiles; CoachDashboardPage no consulta (GOZS-1408)", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";

    const studioMock = crearMockSupabase({ userId: coachId, rol: "ENTRENADOR" });
    serverClient.current = studioMock.client;
    const { userId, rolClaim } = await resolverIdentidadStudio(studioMock.client as any);
    await syncStudioDesdeSupabase(studioMock.client as any, {
      versiones: null,
      currentUserId: userId,
      currentUserRol: rolClaim,
    });
    expect(studioMock.getUser).toHaveBeenCalledTimes(1);
    expect(studioMock.rpc).toHaveBeenCalledTimes(1);
    expect(studioMock.rpc).toHaveBeenCalledWith("sync_studio", { p_versiones: null });
    expect(studioMock.calls.filter((c) => c.table === "perfiles")).toHaveLength(0);

    const dashMock = crearMockSupabase({ userId: coachId, rol: "ADMIN" });
    serverClient.current = dashMock.client;
    // GOZS-1408: el Dashboard no consulta nada en el servidor (identidad del layout, KPIs en el navegador).
    await CoachDashboardPage();
    expect(dashMock.getUser).not.toHaveBeenCalled();
    expect(dashMock.calls).toHaveLength(0);
    expect(dashMock.rpc).not.toHaveBeenCalled();
  });

  it("StudioAgendaPage no consulta nada en el servidor (GOZS-1299: los alumnos salen del dataset del layout)", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";
    const { client, calls, getUser, rpc } = crearMockSupabase({
      userId: coachId,
      rol: "ENTRENADOR",
      appMetadataRol: "ENTRENADOR",
      dataByTable: {
        perfiles: [{ id: "alu-1", nombre_completo: "Ana", rol: "ALUMNO" }],
      },
    });
    serverClient.current = client;

    StudioAgendaPage();

    expect(getUser).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("StudioRankingFuncionalPage (GOZS-1408/1448) lee las clases del rango y una vista_ranking de la clase a la vista: sin auth.getUser, reservas, alumnos, ejercicios, perfiles ni v_prs", async () => {
    const coachId = "00000000-0000-4000-8000-0000000000c1";
    const BOXEO = "00000000-0000-4000-8000-00000000b0c1";
    const FUNCIONAL = "00000000-0000-4000-8000-00000000f0c1";
    const { client, calls, getUser, rpc } = crearMockSupabase({
      userId: coachId,
      rol: "ENTRENADOR",
      appMetadataRol: "ENTRENADOR",
      dataByTable: {
        clases: [
          { id: BOXEO, actividad: "BOXEO", estado: "PROGRAMADA", inicio: "2026-12-10T18:00:00Z" },
          { id: FUNCIONAL, actividad: "FUNCIONAL", estado: "PROGRAMADA", inicio: "2026-12-10T19:00:00Z" },
        ],
      },
    });
    serverClient.current = client;

    await resolverPaginaServidor(StudioRankingFuncionalPage({}));

    expect(getUser).not.toHaveBeenCalled();
    for (const prohibida of [...TABLAS_PROHIBIDAS_AGENDA_RANKING, "perfiles", "ejercicios", "v_prs", "reservas"]) {
      expect(calls.some((c) => c.table === prohibida)).toBe(false);
    }
    expect(calls.map((c) => c.table)).toEqual(["clases"]);
    const clases = calls.find((c) => c.table === "clases")!;
    expect(clases.filters.find((f) => f.op === "or")?.args[0]).toMatch(/^and\(inicio\.gte\..+,inicio\.lte\..+\)$/);
    // La misma clase por defecto que la pantalla (la primera funcional programada), sin ejercicio: lo sugiere el servidor.
    expect(rpc.mock.calls).toEqual([["vista_ranking", { p_ejercicio_id: undefined, p_clase_id: FUNCIONAL, p_limite: 100 }]]);
  });
});
