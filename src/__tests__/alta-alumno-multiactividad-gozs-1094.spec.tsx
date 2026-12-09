import * as React from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

const reportarErrorAppMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: reportarErrorAppMock }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));
// SSR (React 19): leer el estado vigente del store en vez del snapshot inicial.
vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const real = actual.useCoachStudioStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCoachStudioStore: hook };
});

import {
  AltaExitosaResumen,
  InviteStudentModal,
  aplicarResultadoPostAlta,
  armarParamsSuscripcionAlta,
  mensajeAltaConOrigen,
  persistirDatosPostAlta,
  type AltaExitosa,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import { useClasesStore } from "@/store/use-clases-store";
import { useCobrosStore } from "@/store/use-cobros-store";

const COACH = "00000000-0000-0000-0000-00000000c094";
const ALUMNO = "00000000-0000-0000-0000-00000000a094";
const ALUMNO_SIN_DATOS = "00000000-0000-0000-0000-00000000a095";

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

/** Cliente mínimo de Supabase respaldado por PGlite, autenticado como el coach. */
function clientePglite() {
  return {
    from: (tabla: string) => ({
      update: () => ({ eq: async () => ({ error: null }) }),
      upsert: async (filas: Array<Record<string, unknown>>) => {
        if (tabla !== "alumno_actividades") return { error: null };
        try {
          for (const f of filas) {
            await db.query(
              `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre)
               VALUES ($1, $2, $3, $4)
               ON CONFLICT (alumno_id, actividad) DO UPDATE
                 SET veces_por_semana = EXCLUDED.veces_por_semana, pase_libre = EXCLUDED.pase_libre`,
              [f.alumno_id, f.actividad, f.veces_por_semana, f.pase_libre],
            );
          }
          return { error: null };
        } catch (error) {
          return { error };
        }
      },
    }),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      const claves = Object.keys(args);
      const sql = `SELECT * FROM public.${fn}(${claves.map((k, i) => `${k} => $${i + 1}`).join(", ")})`;
      try {
        const res = await como(COACH, sql, claves.map((k) => args[k]));
        return { data: res.rows, error: null };
      } catch (error) {
        return { data: null, error: { message: (error as Error).message, code: (error as { code?: string }).code } };
      }
    },
  } as any;
}

const DATOS: DatosPostAlta = {
  alumnoId: ALUMNO,
  alumnoNombre: "Alumna Multiactividad",
  alumnoEmail: "multi@alumno.test",
  alumnoTelefono: null,
  actividades: [
    { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false },
    { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
  ],
  clasesFijas: [],
  monto: 50000,
  pagado: false,
  medioPago: "TRANSFERENCIA",
  nota: null,
  planId: null,
  planNombre: null,
};

const BASE: AltaExitosa = {
  alumno_id: ALUMNO,
  email: "multi@alumno.test",
  password_temporal: "Temp-1094",
  email_enviado: false,
  mensaje:
    "Alumno creado. Compartile sus credenciales: deberá cambiar la contraseña al ingresar en https://gozster.vercel.app/login.",
};

describe("GOZS-1094 A1: alta con Funcional + Rutinas Online sin plan persiste contratación y cobro", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH}', 'coach1094@test.local'),
        ('${ALUMNO}', 'multi@alumno.test'),
        ('${ALUMNO_SIN_DATOS}', 'sin@alumno.test');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'coach1094@test.local', 'Coach 1094', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${ALUMNO}', 'multi@alumno.test', 'Alumna Multiactividad', 'ALUMNO', '${COACH}', 'ACTIVA'),
        ('${ALUMNO_SIN_DATOS}', 'sin@alumno.test', 'Alumno Sin Datos', 'ALUMNO', '${COACH}', 'ACTIVA')
      ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id, rol = EXCLUDED.rol;
    `);
  }, 60_000);

  beforeEach(() => {
    reportarErrorAppMock.mockClear();
    useClasesStore.setState({ asignarClaseFija: vi.fn(async () => true) } as any);
    useCobrosStore.setState({
      cargarCobros: vi.fn(async () => {}),
      cobros: [],
      registrarCobroInicial: vi.fn(async () => ({})),
    } as any);
  });

  it("el modal manda plan y actividad en null (payload del bug)", () => {
    const params = armarParamsSuscripcionAlta(DATOS);
    expect(params).toMatchObject({ planId: null, actividad: null, monto: 50000, pagado: false });
  });

  it("GIVEN Funcional + Rutinas Online, $50.000 Pendiente WHEN se envía THEN la RPC responde OK, sin advertencias, y cobro + contratación quedan persistidos", async () => {
    const resultado = await persistirDatosPostAlta(clientePglite(), DATOS);

    expect(resultado.advertencias).toEqual([]);
    expect(resultado.cobroRegistrado).toBe(true);
    expect(reportarErrorAppMock).not.toHaveBeenCalled();

    const cobros = await db.query<{ monto: string; estado: string; concepto: string; contratacion_id: string }>(
      `SELECT monto, estado, concepto, contratacion_id FROM public.cobros WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(cobros.rows).toHaveLength(1);
    expect(Number(cobros.rows[0]!.monto)).toBe(50000);
    expect(cobros.rows[0]!.estado).toBe("PENDIENTE");
    expect(cobros.rows[0]!.concepto).toBe("Funcional + Rutinas Online");

    const contr = await db.query<{ estado: string; actividad: string | null; tipo_servicio: string; precio_pactado: string; plan_membresia_id: string | null }>(
      `SELECT estado, actividad, tipo_servicio, precio_pactado, plan_membresia_id FROM public.contrataciones WHERE id = $1`,
      [cobros.rows[0]!.contratacion_id],
    );
    expect(contr.rows[0]!).toMatchObject({ estado: "VIGENTE", actividad: null, tipo_servicio: "PRESENCIAL", plan_membresia_id: null });
    expect(Number(contr.rows[0]!.precio_pactado)).toBe(50000);

    // La RPC no pisa las actividades que el alta ya sincronizó.
    const acts = await db.query<{ actividad: string; veces_por_semana: number | null; pase_libre: boolean }>(
      `SELECT actividad, veces_por_semana, pase_libre FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad`,
      [ALUMNO],
    );
    expect(acts.rows).toEqual([
      { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false },
      { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
    ]);

    const alta = aplicarResultadoPostAlta(BASE, DATOS, resultado);
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={alta} />);
    expect(html).not.toContain('data-testid="alta-alumno-advertencias"');
    expect(html).not.toContain("No pudimos registrar el cobro inicial");
  });

  it("sigue rechazando con 22023 si no hay plan, actividad ni monto", async () => {
    await expect(
      como(COACH, `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid)`, [ALUMNO_SIN_DATOS]),
    ).rejects.toMatchObject({ code: "22023" });
  });
});

describe("GOZS-1098 C1: Arancel mensual obligatorio", () => {
  it("GIVEN el modal con Arancel vacío THEN muestra * accesible, aria-required y el mensaje de obligatorio con Dar de alta deshabilitado", () => {
    const html = renderToStaticMarkup(<InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />);

    const label = html.match(/<label[^>]*for="alta-monto-suscripcion"[^>]*>([\s\S]*?)<\/label>/);
    expect(label, "label del arancel").not.toBeNull();
    expect(label![1]).toContain("Arancel mensual / Suscripción ($)");
    expect(label![1]).toMatch(/<span aria-hidden="true"[^>]*>\*<\/span>/);
    expect(label![1]).toContain('<span class="sr-only">(obligatorio)</span>');

    const input = html.match(/<input[^>]*data-testid="alta-monto-suscripcion"[^>]*>/);
    expect(input![0]).toContain('aria-required="true"');
    expect(input![0]).toContain('aria-invalid="true"');
    expect(input![0]).toContain('aria-describedby="alta-monto-ayuda"');

    const ayuda = html.match(/<p[^>]*id="alta-monto-ayuda"[^>]*>([\s\S]*?)<\/p>/);
    expect(ayuda, "mensaje bajo el input").not.toBeNull();
    expect(ayuda![1]).toContain("obligatorio");
    expect(ayuda![1]).toContain("Dar de alta");
    expect(ayuda![1]).toContain("0 si el alumno está becado");

    const submit = html.match(/<button[^>]*data-testid="invite-student-submit"[^>]*>/);
    expect(submit![0]).toMatch(/disabled=""/);
  });
});

describe("GOZS-1098 C6: el banner del alta usa el origen actual", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GIVEN origin de preview y email_enviado false WHEN se muestra AltaExitosaResumen THEN el banner apunta al login del preview", () => {
    vi.stubGlobal("window", { location: { origin: "https://gozster-git-develop-fresias-projects.vercel.app" } });
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={BASE} />);
    expect(html).toContain("https://gozster-git-develop-fresias-projects.vercel.app/login");
    expect(html).not.toContain("https://gozster.vercel.app/login");
  });

  it("sin window (SSR) usa el fallback de producción, y con email enviado deja el mensaje intacto", () => {
    expect(mensajeAltaConOrigen(BASE, "https://gozster.vercel.app")).toContain("https://gozster.vercel.app/login");
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={BASE} />);
    expect(html).toContain("https://gozster.vercel.app/login");
    const conEmail = { ...BASE, email_enviado: true, mensaje: "Te enviamos un email a https://gozster.vercel.app/login" };
    expect(mensajeAltaConOrigen(conEmail, "https://otro.example")).toBe(conEmail.mensaje);
  });
});
