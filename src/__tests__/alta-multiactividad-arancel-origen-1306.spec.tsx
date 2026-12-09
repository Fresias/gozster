import * as React from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import * as fs from "node:fs";
import * as path from "node:path";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const reportarErrorAppMock = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/reportar-error-app", () => ({ reportarErrorApp: reportarErrorAppMock }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import {
  AltaExitosaResumen,
  InviteStudentModal,
  aplicarResultadoPostAlta,
  persistirDatosPostAlta,
  type AltaExitosa,
  type DatosPostAlta,
} from "@/components/coach/invite-student-modal";
import { useCobrosStore } from "@/store/use-cobros-store";

const COACH = "00000000-0000-0000-0000-000000001306";
const ALUMNO = "00000000-0000-0000-0000-00000000a306";
const ALUMNO_SIN_ACTIVIDADES = "00000000-0000-0000-0000-00000000b306";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach1306@test.local'),
    ('${ALUMNO}', 'alu1306@test.local'),
    ('${ALUMNO_SIN_ACTIVIDADES}', 'alu1306b@test.local');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}', 'coach1306@test.local', 'Coach 1306', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO}', 'alu1306@test.local', 'Alumno Multi', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALUMNO_SIN_ACTIVIDADES}', 'alu1306b@test.local', 'Alumno Vacío', 'ALUMNO', '${COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo,
    rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id,
    estado_membresia = EXCLUDED.estado_membresia;
`;

let db: PGlite;

function comoCoach<T>(sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: COACH, role: "authenticated" }),
    ]);
    await tx.query("SET LOCAL ROLE authenticated");
    return tx.query<T>(sql, params);
  });
}

function errorPg(e: unknown) {
  const err = e as { message?: string; code?: string };
  return { message: err.message ?? String(e), code: err.code };
}

/**
 * Cliente Supabase mínimo sobre PGlite con la sesión del coach: cubre lo que usa
 * `persistirDatosPostAlta` (upsert de alumno_actividades y `rpc`), así la RPC
 * real recibe exactamente los parámetros que arma el modal.
 */
function supabaseSobrePglite() {
  const rpcLlamadas: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const client = {
    from(tabla: string) {
      if (tabla !== "alumno_actividades") throw new Error(`tabla no soportada en el fake: ${tabla}`);
      return {
        async upsert(filas: Array<{ alumno_id: string; actividad: string; veces_por_semana: number | null; pase_libre: boolean }>) {
          try {
            for (const f of filas) {
              await comoCoach(
                `INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre)
                 VALUES ($1, $2, $3, $4)
                 ON CONFLICT (alumno_id, actividad) DO UPDATE
                   SET veces_por_semana = EXCLUDED.veces_por_semana, pase_libre = EXCLUDED.pase_libre`,
                [f.alumno_id, f.actividad, f.veces_por_semana, f.pase_libre],
              );
            }
            return { error: null };
          } catch (e) {
            return { error: errorPg(e) };
          }
        },
      };
    },
    async rpc(fn: string, args: Record<string, unknown>) {
      rpcLlamadas.push({ fn, args });
      const claves = Object.keys(args);
      try {
        const res = await comoCoach(
          `SELECT * FROM public.${fn}(${claves.map((k, i) => `${k} => $${i + 1}`).join(", ")})`,
          claves.map((k) => args[k]),
        );
        return { data: res.rows, error: null };
      } catch (e) {
        return { data: null, error: errorPg(e) };
      }
    },
  };
  return { client: client as any, rpcLlamadas };
}

const DATOS_MULTI: DatosPostAlta = {
  alumnoId: ALUMNO,
  alumnoNombre: "Alumno Multi",
  alumnoEmail: "alu1306@test.local",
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

describe("GOZS-1306 A1: alta multiactividad sin plan persiste contratación y cobro inicial (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Idempotencia: reaplicar la migración nueva no falla ni duplica el cambio.
    await aplicarMigracion(
      db,
      fs.readFileSync(path.join(MIGRATIONS_DIR, "20261209120000_asignar_suscripcion_multiactividad.sql"), "utf-8"),
    );
    await db.exec(SEED);
  }, 60_000);

  afterEach(() => vi.restoreAllMocks());

  it("GIVEN Funcional + Rutinas Online, $50.000 Pendiente de cobro WHEN se envía el alta THEN la RPC responde OK, no hay advertencias y el cobro queda persistido", async () => {
    // El refresco de caché local es secundario y no toca la base de prueba.
    vi.spyOn(useCobrosStore.getState(), "cargarCobros").mockResolvedValue(undefined as never);
    vi.spyOn(useCobrosStore.getState(), "registrarCobroInicial").mockResolvedValue(undefined as never);

    const { client, rpcLlamadas } = supabaseSobrePglite();
    const resultado = await persistirDatosPostAlta(client, DATOS_MULTI);

    // El modal sigue mandando plan y actividad nulos: es la RPC la que ahora lo acepta.
    expect(rpcLlamadas).toHaveLength(1);
    expect(rpcLlamadas[0]!.fn).toBe("asignar_suscripcion_y_cobro");
    expect(rpcLlamadas[0]!.args).toMatchObject({ p_plan_id: null, p_actividad: null, p_monto: 50000, p_pagado: false });

    expect(resultado.advertencias).toEqual([]);
    expect(resultado.cobroRegistrado).toBe(true);
    expect(reportarErrorAppMock).not.toHaveBeenCalled();

    const html = renderToStaticMarkup(
      <AltaExitosaResumen
        alta={aplicarResultadoPostAlta(
          { alumno_id: ALUMNO, email: "alu1306@test.local", password_temporal: "x", email_enviado: true, mensaje: "Alumno creado." },
          DATOS_MULTI,
          resultado,
        )}
      />,
    );
    expect(html).not.toContain('data-testid="alta-alumno-advertencias"');

    const contrataciones = await db.query<{ actividad: string | null; tipo_servicio: string; estado: string; precio_pactado: string }>(
      `SELECT actividad, tipo_servicio, estado, precio_pactado::text FROM public.contrataciones WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(contrataciones.rows).toEqual([
      { actividad: null, tipo_servicio: "PRESENCIAL", estado: "VIGENTE", precio_pactado: "50000.00" },
    ]);

    const cobros = await db.query<{ estado: string; monto: string; concepto: string }>(
      `SELECT estado, monto::text, concepto FROM public.cobros WHERE alumno_id = $1`,
      [ALUMNO],
    );
    expect(cobros.rows).toEqual([{ estado: "PENDIENTE", monto: "50000.00", concepto: "Funcional + Rutinas Online" }]);

    // Las actividades elegidas en el modal quedan intactas (la RPC no las pisa).
    const acts = await db.query<{ actividad: string; veces_por_semana: number | null; pase_libre: boolean }>(
      `SELECT actividad, veces_por_semana, pase_libre FROM public.alumno_actividades WHERE alumno_id = $1 ORDER BY actividad`,
      [ALUMNO],
    );
    expect(acts.rows).toEqual([
      { actividad: "FUNCIONAL", veces_por_semana: 2, pase_libre: false },
      { actividad: "RUTINAS", veces_por_semana: null, pase_libre: true },
    ]);
  });

  it("GIVEN un alumno sin plan, sin actividad y sin actividades habilitadas WHEN se llama la RPC THEN sigue rechazando con 22023", async () => {
    await expect(
      comoCoach(
        `SELECT * FROM public.asignar_suscripcion_y_cobro(p_alumno_id => $1::uuid, p_monto => 1000)`,
        [ALUMNO_SIN_ACTIVIDADES],
      ),
    ).rejects.toMatchObject({ code: "22023" });
  });
});

describe("GOZS-1306 C1: Arancel mensual obligatorio con mensaje explicativo", () => {
  it("GIVEN el modal con Arancel vacío WHEN se renderiza THEN muestra el * accesible, aria-required y el mensaje bajo el input, y Dar de alta está deshabilitado", () => {
    const html = renderToStaticMarkup(<InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />);

    expect(html).toMatch(/Arancel mensual \/ Suscripción \(\$\)<span aria-hidden="true"[^>]*>\*<\/span>/);
    expect(html).toContain('<span class="sr-only"> (obligatorio)</span>');

    const input = html.match(/<input[^>]*data-testid="alta-monto-suscripcion"[^>]*>/)?.[0] ?? "";
    expect(input).toContain('aria-required="true"');
    expect(input).toContain('aria-invalid="true"');
    expect(input).toContain('aria-describedby="alta-monto-suscripcion-ayuda"');

    expect(html).toMatch(
      /<p id="alta-monto-suscripcion-ayuda"[^>]*>El arancel es obligatorio para dar de alta\. Ingresá 0 si el alumno está becado\.<\/p>/,
    );

    const submit = html.match(/<button[^>]*data-testid="invite-student-submit"[^>]*>/)?.[0] ?? "";
    expect(submit).toContain("disabled");
  });
});

describe("GOZS-1306 C6: el banner del alta usa el origen actual para el link de login", () => {
  const MENSAJE_EDGE =
    "Alumno creado. Compartile sus credenciales: deberá cambiar la contraseña al ingresar en https://gozster.vercel.app/login.";
  const ALTA: AltaExitosa = {
    alumno_id: ALUMNO,
    email: "alu1306@test.local",
    password_temporal: "Temp-1306",
    email_enviado: false,
    mensaje: MENSAJE_EDGE,
  };

  afterEach(() => vi.unstubAllGlobals());

  it("GIVEN origin de preview y email_enviado false WHEN se muestra AltaExitosaResumen THEN el banner muestra el login del preview y nunca el de producción", () => {
    vi.stubGlobal("location", { origin: "https://gozster-git-develop-fresias-projects.vercel.app" });

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);

    expect(html).toContain("https://gozster-git-develop-fresias-projects.vercel.app/login");
    expect(html).not.toContain("https://gozster.vercel.app/login");
  });

  it("GIVEN sin origen disponible WHEN se muestra AltaExitosaResumen THEN cae en https://gozster.vercel.app/login", () => {
    vi.stubGlobal("location", undefined);

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);

    expect(html).toContain("https://gozster.vercel.app/login");
  });
});
