/**
 * GOZS-1595 — La ficha del alumno en /studio no vuelve a datos viejos al recargar.
 *
 * Antes: con el snapshot local caliente, la recarga volcaba el snapshot, la ficha leía la rutina y las
 * sesiones, y después llegaba el `sync_studio` con cambios (la asignación y la sesión cambian el
 * directorio). Ese segundo volcado traía rutinas y sesiones vacías y las pisaba sin volver a pedirlas:
 * la ficha mostraba la rutina y después volvía a «sin rutina» y «0 en total» durante más de 30 s.
 *
 * Escenario trampa: el `sync_studio` de la recarga se retiene hasta que la ficha pintó la rutina (en
 * `gozster-dev`, Supabase Nano tarda más que las lecturas de la ficha). Al soltarlo, la ficha sigue
 * con la rutina y «1 en total», y ningún cuadro posterior vuelve al estado viejo.
 */

import { expect, test, type Route } from "@playwright/test";
import { abrirStudio, prepararStudio, STUB_URL } from "./helpers/studio-v3";

const PLAN_ID = "50000001-0000-4000-8000-000000001595";
const DIA_ID = "50000002-0000-4000-8000-000000001595";
const SESION_ID = "60000001-0000-4000-8000-000000001595";
const NOMBRE_RUTINA = "Fuerza Recarga 1595";
const NOMBRE_DIA = "Día 1595 — Empuje";
const SIN_RUTINA = "El alumno no tiene una rutina activa";
const CERO_SESIONES = /(^|\D)0 en total/;

type Fila = Record<string, unknown>;

test.describe("GOZS-1595 · ficha → mutación → recarga de /studio", () => {
  test("TRAMPA: tras asignar rutina y registrar sesión, la recarga muestra rutina y «1 en total» y no vuelve atrás", async ({ page }) => {
    // Cada cuadro de la recarga: si la rutina ya se vio y después aparece el estado viejo, queda anotado.
    await page.addInitScript(
      ({ dia, sinRutina }) => {
        const w = window as unknown as { __gozs1595: { vista: boolean; volvio: string | null } };
        w.__gozs1595 = { vista: false, volvio: null };
        const cuadro = () => {
          const ficha = document.body?.textContent ?? "";
          const resumen = document.querySelector('[data-testid="ficha-resumen-sesion"]')?.textContent ?? "";
          if (ficha.includes(dia)) w.__gozs1595.vista = true;
          else if (w.__gozs1595.vista && !w.__gozs1595.volvio && ficha.includes(sinRutina)) w.__gozs1595.volvio = "sin rutina";
          if (w.__gozs1595.vista && !w.__gozs1595.volvio && /(^|\D)0 en total/.test(resumen)) w.__gozs1595.volvio = "0 en total";
          requestAnimationFrame(cuadro);
        };
        requestAnimationFrame(cuadro);
      },
      { dia: NOMBRE_DIA, sinRutina: SIN_RUTINA },
    );

    const bundle = await prepararStudio(page, "light");
    const fx = bundle.fixtures as { planes_entrenamiento: Fila[]; dias_rutina: Fila[]; registro_sesiones: Fila[] };
    // Un alumno activo sin rutina ni sesiones: el estado de partida es «sin rutina» y «0 en total».
    const alumno = bundle.alumnos.find(
      (a) =>
        !(a as Fila).fecha_baja &&
        ((a as Fila).estado_cuenta ?? "ACTIVO") === "ACTIVO" &&
        !fx.planes_entrenamiento.some((p) => p.alumno_id === a.id) &&
        !fx.registro_sesiones.some((s) => s.alumno_id === a.id),
    );
    expect(alumno, "las fixtures necesitan un alumno sin rutina ni sesiones").toBeTruthy();
    const alumnoId = alumno!.id;

    await abrirStudio(page, `/studio?alumno=${alumnoId}`);
    const resumen = page.getByTestId("ficha-resumen-sesion");
    await expect(resumen).toContainText(CERO_SESIONES, { timeout: 45_000 });
    await expect(page.getByText(SIN_RUTINA)).toBeVisible();
    // El snapshot local ya existe: la recarga pinta desde él (ahí estaba el defecto).
    await expect
      .poll(() =>
        page.evaluate(async () => {
          const cache = await caches.open("gozs-studio-snapshot-v1");
          return (await cache.keys()).length;
        }),
      )
      .toBe(1);

    // Lo que dejan en la base la asignación del entrenador y la sesión del alumno.
    const ahora = new Date().toISOString();
    await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
      data: {
        ...bundle.fixtures,
        planes_entrenamiento: [
          ...fx.planes_entrenamiento,
          {
            id: PLAN_ID,
            profesor_id: bundle.ids.coachId,
            alumno_id: alumnoId,
            nombre: NOMBRE_RUTINA,
            estado: "ACTIVO",
            tipo: "DE_ALUMNO",
            fecha_inicio: ahora.slice(0, 10),
            fecha_fin: null,
            comentarios: null,
            created_at: ahora,
            updated_at: ahora,
          },
        ],
        dias_rutina: [
          ...fx.dias_rutina,
          { id: DIA_ID, plan_id: PLAN_ID, nombre: NOMBRE_DIA, orden: 1, created_at: ahora, updated_at: ahora },
        ],
        registro_sesiones: [
          { id: SESION_ID, alumno_id: alumnoId, dia_id: DIA_ID, fecha: ahora, duracion_minutos: 55, volumen_total_kg: 0, estado: "COMPLETADA" },
          ...fx.registro_sesiones,
        ],
      },
    });

    // El `sync_studio` de la recarga espera a que la ficha haya pintado la rutina.
    let soltarSync!: () => void;
    const syncRetenido = new Promise<void>((r) => (soltarSync = r));
    await page.route("**/rest/v1/rpc/sync_studio", async (route: Route) => {
      if (route.request().method() === "OPTIONS") return route.continue();
      await syncRetenido;
      return route.continue();
    });
    const syncRecarga = page.waitForResponse((r) => r.url().includes("/rpc/sync_studio") && r.request().method() === "POST");

    await page.reload();
    const t0 = Date.now();
    await expect(page.getByText(NOMBRE_DIA).first()).toBeVisible({ timeout: 3_000 });
    await expect(resumen).toContainText(/(^|\D)1 en total/, { timeout: Math.max(1, 3_000 - (Date.now() - t0)) });

    soltarSync();
    const respuesta = await syncRecarga;
    // Es una respuesta con cambios (si no, no se vuelca nada y no hay nada que probar).
    expect((await respuesta.json()).sin_cambios).toBe(false);
    await page.waitForLoadState("networkidle");

    await expect(page.getByText(NOMBRE_DIA).first()).toBeVisible();
    await expect(page.getByText(SIN_RUTINA)).toHaveCount(0);
    await expect(resumen).toContainText(/(^|\D)1 en total/);
    expect(await page.evaluate(() => (window as unknown as { __gozs1595: { volvio: string | null } }).__gozs1595.volvio)).toBeNull();
  });
});
