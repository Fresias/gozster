import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import {
  como,
  definirSuiteConjuntos,
  F,
  leerPoliticas,
  plan,
  SEMILLA_CLASES_PROFESOR,
  U,
  U_EXTRA,
} from "./helpers/rls-conjuntos";

/**
 * GOZS-1647 (OPT-16, ADR-006): `private.es_profesor_de_clase(clase_id)` por fila pasa a
 * `clase_id IN (SELECT private.mis_clases())` en las lecturas de `reservas` y `feedback_clase`.
 * La foto de aislamiento suma un ALUMNO listado como profesor de la clase 2 (escenario trampa) y un
 * alumno con la contratación vencida. Migraciones en `${MIGRATIONS_DIR}`.
 */
definirSuiteConjuntos(
  {
    migracion: "20261230164700_opt16_rls_conjuntos_clases.sql",
    tablas: ["reservas", "feedback_clase"],
    politicas: ["feedback_clase.feedback_clase_select", "reservas.reservas_select_alumno_o_entrenador"],
    consultasPlan: [`SELECT * FROM public.reservas`],
    semillaExtra: SEMILLA_CLASES_PROFESOR,
    usuariosExtra: Object.values(U_EXTRA),
    anclas: [
      // Escenario trampa: el ALUMNO listado como profesor de la clase 2 ve su reserva y las 5 de la clase 2...
      [U_EXTRA.ALUMNO_PROF, "reservas:select", 6],
      // ...pero de feedback solo el suyo: la rama de profesor exige es_entrenador_o_admin.
      [U_EXTRA.ALUMNO_PROF, "feedback_clase:select", 1],
      [U_EXTRA.ALUMNO_VENCIDA, "reservas:select", 2],
      [U_EXTRA.ALUMNO_VENCIDA, "feedback_clase:select", 1],
      [U.ADMIN, "reservas:select", 11],
      [U.ADMIN, "feedback_clase:select", 10],
      [U.COACH_A, "reservas:select", 6], // A, D y la alumna vencida en las dos clases
      [U.COACH_B, "reservas:select", 7], // B en la clase 2 + las 6 de su clase 1
      [U.APOYO, "feedback_clase:select", 6], // A en la clase 1 + las 5 de su clase 2
      [U.AUX, "reservas:select", 0],
      [U.ALUMNO_A, "reservas:select", 2],
    ],
  },
  { describe, it, expect, beforeAll, afterAll },
  ({ db }) => {
    it("GIVEN la migración WHEN se leen las policies de lectura THEN usan mis_clases() y no es_profesor_de_clase(", async () => {
      const politicas = await leerPoliticas(db());
      const quals = Object.fromEntries(
        politicas
          .filter((p) => ["reservas_select_alumno_o_entrenador", "feedback_clase_select"].includes(p.policyname))
          .map((p) => [p.policyname, p.qual ?? ""]),
      );
      expect(Object.keys(quals).sort()).toEqual(["feedback_clase_select", "reservas_select_alumno_o_entrenador"]);
      for (const [nombre, qual] of Object.entries(quals)) {
        expect(qual, nombre).not.toMatch(/es_profesor_de_clase\(/);
        expect(qual, nombre).toContain("private.mis_clases()");
      }
    });

    it("GIVEN private.mis_clases WHEN se mira pg_proc THEN es SECURITY DEFINER, search_path vacío y sin PUBLIC ni anon", async () => {
      const { rows } = await db().query<{ prosecdef: boolean; proconfig: string[]; acl: string }>(
        `SELECT prosecdef, proconfig, coalesce(proacl::text, '') AS acl FROM pg_proc WHERE oid = 'private.mis_clases()'::regprocedure`,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]!.prosecdef).toBe(true);
      expect(rows[0]!.proconfig).toEqual(['search_path=""']);
      expect(rows[0]!.acl).toMatch(/authenticated=X/);
      expect(rows[0]!.acl).not.toMatch(/(^|[{,])=X/); // PUBLIC
      expect(rows[0]!.acl).not.toMatch(/anon=/);
    });

    it("GIVEN el rol anon WHEN llama a private.mis_clases() THEN recibe permiso denegado", async () => {
      await db().exec("BEGIN");
      try {
        await db().exec("SET LOCAL ROLE anon");
        await expect(db().query("SELECT private.mis_clases()")).rejects.toMatchObject({ code: "42501" });
      } finally {
        await db().exec("ROLLBACK");
      }
    });

    it("GIVEN un profesor WHEN llama a mis_clases() THEN recibe solo sus clases, sin filtro de rol", async () => {
      const clases = (uid: string) =>
        como(db(), uid, async () =>
          (await db().query<{ id: string }>("SELECT private.mis_clases() AS id ORDER BY 1")).rows.map((r) => r.id),
        );
      expect(await clases(U.COACH_B)).toEqual([F.CLASE_1]);
      expect(await clases(U.APOYO)).toEqual([F.CLASE_2]);
      expect(await clases(U_EXTRA.ALUMNO_PROF)).toEqual([F.CLASE_2]);
      expect(await clases(U.ADMIN)).toEqual([]);
    });

    it("GIVEN un entrenador WHEN lee feedback por reserva_id THEN la reserva se busca por fila, sin hashed SubPlan sobre reservas", async () => {
      const ids = [0, 1, 2, 3].flatMap((i) => [F.reservaC1(i), F.reservaC2(i)]);
      const p = await plan(
        db(),
        U.COACH_A,
        `SELECT * FROM public.feedback_clase WHERE reserva_id IN (${ids.map((x) => `'${x}'`).join(", ")})`,
      );
      // El único hashed SubPlan permitido es el de un conjunto (mis_alumnos / mis_clases), no uno que recorra reservas.
      const bloques = p.split(/\n(?=\s*(?:->\s*)?(?:hashed )?SubPlan|\s*InitPlan)/);
      const hashedSobreReservas = bloques.filter((b) => /hashed SubPlan/.test(b.split("\n")[0]!) && /on reservas\b/.test(b));
      expect(hashedSobreReservas, p).toEqual([]);
      expect(p).toMatch(/Limit/);
      expect(p).not.toMatch(/es_profesor_de_clase/);
    });
  },
);
