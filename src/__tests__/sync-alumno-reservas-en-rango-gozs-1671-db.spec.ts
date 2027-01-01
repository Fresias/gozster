import * as fs from "node:fs";
import * as path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada, MEMBRESIAS_SIN_TRIGGER, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1671: el bloque `clases` de `sync_alumno` trae solo las reservas de clases desde `rango.desde`,
// y su versión se calcula sobre ese mismo subconjunto.

const id = (n: number) => `16710000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = id(0xc1);
const A = id(0xa1);
const B = id(0xb1);
const VIEJAS = [1, 2, 3]; // hace ~6 meses, con reserva
const EN_RANGO = [4, 5]; // con reserva
const VIEJA_LIBRE = 6;
const EN_RANGO_LIBRE = 7;
const POSTERIOR = 8; // después de `hasta`, sin reserva inicial
const clase = (n: number) => id(0x100 + n);
const reserva = (n: number) => id(0x200 + n);

const DIA = 86_400_000;
const enDias = (d: number) => new Date(Date.now() + d * DIA).toISOString();
const RANGO = { desde: enDias(-14), hasta: enDias(30) };

type Fila = { id: string; estado: string };
type BloqueClases = {
  version: string;
  sinCambios?: true;
  reservas?: Fila[];
  resumen?: { asistencias: { reserva_id: string }[] };
};

let db: PGlite;

async function sync(version: string | null = null): Promise<BloqueClases> {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: A, role: "authenticated" })]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    const r = await tx.query<{ r: { clases: BloqueClases } }>(`SELECT public.sync_alumno($1::jsonb) AS r`, [
      JSON.stringify({ clases: version, rango: RANGO }),
    ]);
    return r.rows[0]!.r.clases;
  });
}

const reservar = (n: number, alumno = A, idReserva = reserva(n), estado = "ANOTADO") =>
  db.query(`INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES ($1, $2, $3, $4)`, [idReserva, clase(n), alumno, estado]);

const ids = (b: BloqueClases) => (b.reservas ?? []).map((r) => r.id).sort();

describe("GOZS-1671 · sync_alumno acota las reservas al rango", () => {
  beforeEach(async () => {
    db = await crearDbMigrada();
    const inicios: [number, number][] = [
      [1, -180], [2, -182], [3, -184], [4, -2], [5, 2], [VIEJA_LIBRE, -178], [EN_RANGO_LIBRE, 3], [POSTERIOR, 45],
    ];
    // Sin triggers: se siembran reservas de clases ya pasadas.
    await db.exec(`
      SET session_replication_role = replica;
      INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'c@t1671'), ('${A}', 'a@t1671'), ('${B}', 'b@t1671');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
        ('${COACH}', 'c@t1671', 'Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
        ('${A}', 'a@t1671', 'Alumna A', 'ALUMNO', '${COACH}', 'ACTIVA'),
        ('${B}', 'b@t1671', 'Alumno B', 'ALUMNO', '${COACH}', 'ACTIVA');
      INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
        ${inicios.map(([n, d]) => `('${clase(n)}', 'FUNCIONAL', '${enDias(d)}', 60, 20)`).join(", ")};
      ${MEMBRESIAS_SIN_TRIGGER}
    `);
    for (const n of [...VIEJAS, ...EN_RANGO]) await reservar(n);
    await reservar(4, B, id(0x301));
  });

  it("3 reservas de hace 6 meses + 2 en rango: viajan solo las 2 del rango", async () => {
    const r = await sync();
    expect(ids(r)).toEqual(EN_RANGO.map(reserva));
  });

  it("una reserva nueva en rango cambia la versión y viaja", async () => {
    const r1 = await sync();
    await reservar(EN_RANGO_LIBRE);
    const r2 = await sync(r1.version);
    expect(r2.sinCambios).toBeUndefined();
    expect(r2.version).not.toBe(r1.version);
    expect(ids(r2)).toEqual([...EN_RANGO, EN_RANGO_LIBRE].map(reserva));
  });

  it("TRAMPA: una reserva nueva o editada fuera de rango no cambia la versión (sinCambios)", async () => {
    // AUSENTE/CANCELADO: no son asistencias, así que el resumen (historial) tampoco cambia.
    const r1 = await sync();
    await reservar(VIEJA_LIBRE, A, reserva(VIEJA_LIBRE), "AUSENTE");
    const sinCambios = { version: r1.version, sinCambios: true };
    expect(await sync(r1.version)).toEqual(sinCambios);
    await db.query(`UPDATE public.reservas SET estado = 'CANCELADO', updated_at = now() + interval '1 minute' WHERE id = $1`, [reserva(VIEJA_LIBRE)]);
    expect(await sync(r1.version)).toEqual(sinCambios);
  });

  it("una asistencia nueva fuera de rango llega por el resumen (historial), no por las reservas", async () => {
    const r1 = await sync();
    await reservar(VIEJA_LIBRE);
    const r2 = await sync(r1.version);
    expect(r2.resumen?.asistencias.map((a) => a.reserva_id)).toContain(reserva(VIEJA_LIBRE));
    expect(ids(r2)).toEqual(EN_RANGO.map(reserva));
  });

  it("una reserva de una clase posterior a `hasta` no se pierde: cambia la versión y viaja", async () => {
    const r1 = await sync();
    await reservar(POSTERIOR);
    const r2 = await sync(r1.version);
    expect(ids(r2)).toEqual([...EN_RANGO, POSTERIOR].map(reserva));
  });

  it("cancelar o borrar una reserva del rango cambia la versión", async () => {
    const r1 = await sync();
    await db.query(`UPDATE public.reservas SET estado = 'CANCELADO', updated_at = now() + interval '1 minute' WHERE id = $1`, [reserva(5)]);
    const r2 = await sync(r1.version);
    expect(r2.reservas?.find((x) => x.id === reserva(5))?.estado).toBe("CANCELADO");
    await db.query(`DELETE FROM public.reservas WHERE id = $1`, [reserva(5)]);
    expect(ids(await sync(r2.version))).toEqual([reserva(4)]);
  });

  // Alumno · días y calendario (20261231272000) reemplazó sync_alumno para sumarle el bloque opcional
  // `diasEntreno`, justo antes del RETURN. Este caso sigue trabando que nada más cambió: el bloque se
  // compara entero y se saca; el resto tiene que ser OPT-01 con las dos subconsultas de reservas.
  it("respecto de OPT-01 solo cambian las dos subconsultas de reservas y el bloque diasEntreno (mismo resto del cuerpo, atributos y permisos)", async () => {
    const definicion = async () =>
      (
        await db.query<{ src: string; atributos: string }>(
          `SELECT p.prosrc AS src,
                  jsonb_build_array(pg_get_function_arguments(p.oid), pg_get_function_result(p.oid), p.prosecdef,
                                    p.provolatile, p.proconfig, p.proacl::text)::text AS atributos
             FROM pg_proc p WHERE p.oid = 'public.sync_alumno(jsonb)'::regprocedure`,
        )
      ).rows[0]!;
    // GOZS-1826 cambió auth.uid()/auth.role() por los helpers de identidad: se compara sin ese cambio.
    const actual = await definicion();
    const nueva = { ...actual, src: actual.src.replace(/private\.uid_actual\(\)/g, "auth.uid()").replace(/private\.rol_actual\(\)/g, "auth.role()") };
    await db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, "20261231170000_opt01_sync_alumno_bloques_arranque.sql"), "utf-8"));
    const anterior = await definicion();
    expect(nueva.atributos).toBe(anterior.atributos);

    const lineas = (s: string) => s.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("--"));
    const [antes, conDias] = [lineas(anterior.src), lineas(nueva.src)];
    const BLOQUE_DIAS = [
      "IF p_versiones ? 'diasEntreno' THEN",
      "SELECT jsonb_build_object('dias', to_jsonb(de.dias), 'hora', to_char(de.hora, 'HH24:MI'))",
      "INTO v_bloque",
      "FROM public.alumno_dias_entreno de",
      "WHERE de.alumno_id = v_uid;",
      "v_ver := md5(coalesce(v_bloque::text, '-'));",
      "IF p_versiones ->> 'diasEntreno' IS NOT DISTINCT FROM v_ver THEN",
      "v_salida := v_salida || jsonb_build_object('diasEntreno', jsonb_build_object('version', v_ver, 'sinCambios', true));",
      "ELSE",
      "v_salida := v_salida || jsonb_build_object('diasEntreno', jsonb_build_object('version', v_ver, 'elegidos', v_bloque));",
      "END IF;",
      "END IF;",
    ];
    const inicioDias = conDias.indexOf(BLOQUE_DIAS[0]!);
    expect(inicioDias).toBeGreaterThan(-1);
    expect(conDias.slice(inicioDias, inicioDias + BLOQUE_DIAS.length)).toEqual(BLOQUE_DIAS);
    expect(conDias.slice(inicioDias + BLOQUE_DIAS.length)).toEqual(["RETURN v_salida;", "END;"]);
    const despues = [...conDias.slice(0, inicioDias), ...conDias.slice(inicioDias + BLOQUE_DIAS.length)];
    const quitadas = antes.filter((l) => !despues.includes(l));
    expect(quitadas).toHaveLength(2);
    for (const l of quitadas) expect(l).toContain("FROM public.reservas r WHERE r.alumno_id = v_uid)");
    // Sin esas dos subconsultas, el resto es idéntico y en el mismo orden.
    const recorte = "FROM public.reservas r JOIN public.clases c ON c.id = r.clase_id WHERE r.alumno_id = v_uid AND c.inicio >= v_desde)";
    const plano = (l: string[]) => l.join(" ").replace(/\( SELECT/g, "(SELECT");
    expect(plano(despues).split(recorte)).toHaveLength(3);
    expect(plano(despues).replaceAll(recorte, "FROM public.reservas r WHERE r.alumno_id = v_uid)")).toBe(plano(antes));
  });
});
