import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";
import {
  PLANTILLAS_GENERICAS,
  PLANTILLA_ADAPTACION_ID,
  PLANTILLA_PIERNAS_CORE_ID,
  PLANTILLA_TORSO_ID,
} from "@/services/plantillas-genericas";
import { AssignRoutinePreviewModal } from "@/components/coach/assign-routine-preview-modal";
import { obtenerPlantillasGenericasDisponibles } from "@/services/rutinas-service";
import type { Perfil } from "@/types/database.types";

// GOZS-1381: asignar una plantilla genérica daba GZ010 porque sus UUID fijos no tenían fila en la base.

const COACH = "00000000-0000-0000-0000-0000001381c1";
const OTRO_COACH = "00000000-0000-0000-0000-0000001381c2";
const ALUMNO = "00000000-0000-0000-0000-0000001381a1";
const HUERFANA = "13810000-0000-4000-8000-000000000001";

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

async function asignar(sub: string, planId: string) {
  try {
    const r = await como<{ id: string }>(sub, `SELECT public.asignar_rutina_a_alumno($1, $2) AS id`, [
      planId,
      ALUMNO,
    ]);
    return { id: r.rows[0]!.id, error: null };
  } catch (e) {
    return { id: null, error: e as { message: string; code?: string } };
  }
}

describe("GOZS-1381 · base: las plantillas genéricas existen y son asignables", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'c1@t1381'), ('${OTRO_COACH}', 'c2@t1381'), ('${ALUMNO}', 'a1@t1381');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
        ('${COACH}', 'c1@t1381', 'Coach 1381', 'ENTRENADOR', 'ACTIVA', NULL),
        ('${OTRO_COACH}', 'c2@t1381', 'Otro Coach 1381', 'ENTRENADOR', 'ACTIVA', NULL),
        ('${ALUMNO}', 'a1@t1381', 'Alumno 1381', 'ALUMNO', 'ACTIVA', '${COACH}')
      ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
      INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo)
        VALUES ('${HUERFANA}', NULL, NULL, 'Plantilla huérfana', 'ACTIVO', 'PLANTILLA');
    `);
  });

  it("la base recién migrada tiene las 3 plantillas con los mismos días y ejercicios que el catálogo de Studio", async () => {
    for (const plantilla of PLANTILLAS_GENERICAS) {
      const r = await db.query<{ nombre: string; series: number; repeticiones: string; descanso: number }>(
        `SELECT e.nombre, eer.series, eer.repeticiones, eer.descanso_segundos AS descanso
           FROM public.planes_entrenamiento p
           JOIN public.dias_rutina d ON d.plan_id = p.id
           JOIN public.ejercicios_en_rutina eer ON eer.dia_id = d.id
           JOIN public.ejercicios e ON e.id = eer.ejercicio_id
          WHERE p.id = $1 AND p.alumno_id IS NULL AND p.profesor_id IS NULL AND d.id = $2
          ORDER BY eer.orden`,
        [plantilla.id, plantilla.dias[0]!.id],
      );
      expect(r.rows).toEqual(
        plantilla.dias[0]!.ejercicios.map((e) => ({
          nombre: e.nombre,
          series: e.series,
          repeticiones: e.repeticiones.replace(/\s*s$/, ""),
          descanso: e.descanso_segundos,
        })),
      );
    }
  });

  it("GIVEN el entrenador del alumno WHEN asigna cada una de las 3 genéricas THEN el alumno queda con el plan ACTIVO, sin GZ010", async () => {
    for (const plantilla of PLANTILLAS_GENERICAS) {
      const { id, error } = await asignar(COACH, plantilla.id);
      expect(error).toBeNull();
      const r = await db.query<{ alumno_id: string; profesor_id: string; estado: string; nombre: string; ejercicios: number }>(
        `SELECT p.alumno_id, p.profesor_id, p.estado, p.nombre,
                (SELECT count(*)::int FROM public.ejercicios_en_rutina eer
                   JOIN public.dias_rutina d ON d.id = eer.dia_id WHERE d.plan_id = p.id) AS ejercicios
           FROM public.planes_entrenamiento p WHERE p.id = $1`,
        [id],
      );
      expect(r.rows[0]).toEqual({
        alumno_id: ALUMNO,
        profesor_id: COACH,
        estado: "ACTIVO",
        nombre: plantilla.nombre,
        ejercicios: plantilla.dias[0]!.ejercicios.length,
      });
    }
    const activos = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.planes_entrenamiento WHERE alumno_id = $1 AND estado = 'ACTIVO'`,
      [ALUMNO],
    );
    expect(activos.rows[0]!.n).toBe(1);
  });

  it("la excepción es solo para el catálogo: otro plan global y un entrenador ajeno siguen rechazados", async () => {
    const huerfana = await asignar(COACH, HUERFANA);
    expect(huerfana.error?.code).toBe("GZ010");
    expect(huerfana.error?.message).toContain("No tienes permiso");

    const ajeno = await asignar(OTRO_COACH, PLANTILLA_ADAPTACION_ID);
    expect(ajeno.error?.code).toBe("GZ010");
    expect(ajeno.error?.message).toContain("no está asignado");

    // Un alumno no puede clonarse una plantilla genérica como propia.
    await expect(
      como(ALUMNO, `SELECT public.clonar_plan_entrenamiento($1, 'copia')`, [PLANTILLA_ADAPTACION_ID]),
    ).rejects.toThrow("No autorizado");
  });

  it("plantillas_genericas_disponibles: el entrenador ve las 3, el alumno ninguna", async () => {
    const coach = await como<{ id: string }>(COACH, `SELECT id FROM public.plantillas_genericas_disponibles() AS id ORDER BY id`);
    expect(coach.rows.map((r) => r.id)).toEqual(
      [PLANTILLA_ADAPTACION_ID, PLANTILLA_TORSO_ID, PLANTILLA_PIERNAS_CORE_ID].sort(),
    );
    const alumno = await como<{ id: string }>(ALUMNO, `SELECT id FROM public.plantillas_genericas_disponibles() AS id`);
    expect(alumno.rows).toEqual([]);
  });

  it("RLS: un entrenador no puede editar ni borrar las genéricas (ni sus días ni sus ejercicios)", async () => {
    const intentar = async (sql: string) => {
      try {
        return (await como(COACH, sql)).affectedRows ?? 0;
      } catch {
        return 0; // un rechazo de permisos también cuenta como «no se tocó nada»
      }
    };
    expect(await intentar(`UPDATE public.planes_entrenamiento SET nombre = 'x' WHERE id = '${PLANTILLA_ADAPTACION_ID}'`)).toBe(0);
    expect(await intentar(`DELETE FROM public.planes_entrenamiento WHERE id = '${PLANTILLA_ADAPTACION_ID}'`)).toBe(0);
    expect(await intentar(`UPDATE public.dias_rutina SET nombre = 'x' WHERE plan_id = '${PLANTILLA_ADAPTACION_ID}'`)).toBe(0);
    expect(await intentar(`DELETE FROM public.ejercicios_en_rutina WHERE dia_id IN
      (SELECT id FROM public.dias_rutina WHERE plan_id = '${PLANTILLA_ADAPTACION_ID}')`)).toBe(0);

    const intacta = await db.query<{ nombre: string; eer: number }>(
      `SELECT p.nombre, (SELECT count(*)::int FROM public.ejercicios_en_rutina e
                           JOIN public.dias_rutina d ON d.id = e.dia_id WHERE d.plan_id = p.id) AS eer
         FROM public.planes_entrenamiento p WHERE p.id = $1`,
      [PLANTILLA_ADAPTACION_ID],
    );
    expect(intacta.rows[0]).toEqual({ nombre: "Adaptación - Primer día de gimnasio", eer: 5 });
  });

  it("(trampa) si una plantilla no tiene fila, la RPC deja de informarla", async () => {
    await db.exec(`DELETE FROM public.planes_entrenamiento WHERE id = '${PLANTILLA_TORSO_ID}'`);
    const r = await como<{ id: string }>(COACH, `SELECT id FROM public.plantillas_genericas_disponibles() AS id`);
    expect(r.rows.map((x) => x.id)).not.toContain(PLANTILLA_TORSO_ID);
    expect(r.rows).toHaveLength(2);
  });
});

const ALUMNO_PERFIL: Perfil = {
  id: ALUMNO,
  email: "a1@t1381",
  nombre_completo: "Alumno 1381",
  rol: "ALUMNO",
  estado_membresia: "ACTIVA",
  profesor_asignado_id: COACH,
  fecha_baja: null,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-10T10:00:00Z",
};

const render = (idsDisponibles: readonly string[] | null) =>
  renderToStaticMarkup(
    createElement(AssignRoutinePreviewModal, {
      isOpen: true,
      onClose: vi.fn(),
      alumno: ALUMNO_PERFIL,
      onConfirmAssign: vi.fn(),
      idsDisponibles,
    }),
  );

const continuarDeshabilitado = (html: string) =>
  / disabled=""/.test(html.match(/<button[^>]*data-testid="btn-continuar-confirmacion"[^>]*>/)?.[0] ?? "");

describe("GOZS-1381 · modal: no ofrece plantillas que no se pueden asignar", () => {
  it("(trampa) GIVEN una base sin las filas WHEN se abre el modal THEN no hay opciones, avisa y no deja continuar", () => {
    const html = render([]);
    expect(html).not.toContain('data-testid="opcion-plantilla-');
    expect(html).not.toContain('data-testid="preview-rutina-generica"');
    expect(html).toContain('data-testid="plantillas-genericas-vacio"');
    expect(html).toContain("Mis Plantillas");
    expect(continuarDeshabilitado(html)).toBe(true);
  });

  it("si falta una sola, ofrece solo las que existen", () => {
    const html = render([PLANTILLA_ADAPTACION_ID, PLANTILLA_PIERNAS_CORE_ID]);
    expect(html).toContain(`data-testid="opcion-plantilla-${PLANTILLA_ADAPTACION_ID}"`);
    expect(html).toContain(`data-testid="opcion-plantilla-${PLANTILLA_PIERNAS_CORE_ID}"`);
    expect(html).not.toContain(`data-testid="opcion-plantilla-${PLANTILLA_TORSO_ID}"`);
    expect(html).toContain("Plantillas Genéricas Disponibles (2)");
    expect(continuarDeshabilitado(html)).toBe(false);
  });

  it("mientras consulta la base no ofrece ninguna ni deja continuar", () => {
    const html = render(null);
    expect(html).toContain('data-testid="plantillas-genericas-cargando"');
    expect(html).not.toContain('data-testid="opcion-plantilla-');
    expect(html).not.toContain('data-testid="plantillas-genericas-vacio"');
    expect(continuarDeshabilitado(html)).toBe(true);
  });

  it("con las 3 en la base ofrece las 3", () => {
    const html = render(PLANTILLAS_GENERICAS.map((p) => p.id));
    for (const p of PLANTILLAS_GENERICAS) {
      expect(html).toContain(`data-testid="opcion-plantilla-${p.id}"`);
    }
  });
});

describe("GOZS-1381 · servicio obtenerPlantillasGenericasDisponibles", () => {
  it("devuelve los ids de la RPC", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [PLANTILLA_ADAPTACION_ID], error: null });
    const ids = await obtenerPlantillasGenericasDisponibles({ rpc } as never);
    expect(rpc).toHaveBeenCalledWith("plantillas_genericas_disponibles");
    expect(ids).toEqual([PLANTILLA_ADAPTACION_ID]);
  });

  it("ante un error no ofrece ninguna (mejor vacío que un GZ010)", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST202", message: "no existe" } });
    expect(await obtenerPlantillasGenericasDisponibles({ rpc } as never)).toEqual([]);
  });
});
