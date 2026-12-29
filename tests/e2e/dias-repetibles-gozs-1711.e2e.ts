import { expect, test, type Page } from "@playwright/test";
import { FIXTURE_BASE, LUCIA_ID, prepararEntorno, STUB_URL } from "./helpers/athlete-v7-recetas";
import { abrirRutinaDeAlumna, builder, evidencia, prepararSesion, publicar, sembrar } from "./helpers/qa-constructor";
import { esperarSeccionRevelada } from "./helpers/studio-v3";

// GOZS-1711: el entrenador marca un día «Repetible» y el alumno lo hace cuando quiere, las veces que quiere.

const [D1, D2, CORE] = FIXTURE_BASE.dias_rutina.map((d: { id: string }) => d.id) as [string, string, string];
const LUNES = "2026-11-16T18:00:00-03:00"; // la app corre el martes 2026-11-17

const sesion = (n: number, dia_id: string) => ({
  id: `66666666-6666-4666-8666-6666666667${String(n).padStart(2, "0")}`,
  alumno_id: LUCIA_ID, dia_id, fecha: LUNES, estado: "COMPLETADA", duracion_minutos: 40, volumen_total_kg: 0,
  effective_volume_kg: 0, motivo_cambio_dia: null, dia_sugerido_id: null, created_at: LUNES, updated_at: LUNES,
});

async function abrirInicio(page: Page, repetibles: string[], sesiones: ReturnType<typeof sesion>[] = []) {
  const fixture = structuredClone(FIXTURE_BASE);
  for (const d of fixture.dias_rutina) {
    d.repetible = repetibles.includes(d.id);
    if (d.id === CORE) d.nombre = "Core";
  }
  fixture.registro_sesiones = [...sesiones, ...fixture.registro_sesiones];
  await prepararEntorno(page, { tema: "light", fixture });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
}

const fila = (page: Page, id: string) => page.getByTestId(`dia-row-${id}`);

// Celular y escritorio alcanzan: sin etiqueta corre solo en `desktop` y con `@mobile` solo en `mobile`
// (ver `grep`/`grepInvert` de los proyectos en playwright.config.ts).
for (const etiqueta of ["", "@mobile "]) test.describe(`${etiqueta}GOZS-1711 · días repetibles`, () => {
  test.afterAll(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("atleta: el repetible va aparte, arranca sin motivo, se cierra sin conexión y cuenta cada vez", async ({ page }, info) => {
    test.setTimeout(120_000);
    await abrirInicio(page, [CORE], [sesion(1, CORE)]);
    await expect(page.getByTestId("dias-repetibles")).toContainText("Repetible · 1× esta semana");
    await expect(page.getByTestId("empezar-dia-btn")).toContainText("Empezar Día 1");
    await expect(page.getByTestId("progreso-semana")).toContainText("1/3");
    expect((await fila(page, CORE).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await evidencia(page, info, "atleta-inicio");

    await page.getByTestId("hacer-otro-dia-btn").click();
    await expect(page.getByTestId("sheet-repetibles")).toBeVisible();
    await evidencia(page, info, "atleta-otro-dia");
    await page.getByTestId(`sheet-option-repetible-${CORE}`).click();
    await expect(page.getByTestId("live-workout-container")).toBeVisible();
    await expect(page.getByTestId("seccion-motivo-cambio-dia")).toHaveCount(0);

    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.locator('[data-testid^="exercise-select-btn-"]').first().click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId("tab-registro-dia").click();
    await page.getByTestId("terminar-entrenamiento-btn").click();
    await expect(page.getByTestId("cierre-dia-modal")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("racha-dias-valor")).toHaveText("Racha semanal: 2 de 3 días");
    await evidencia(page, info, "atleta-cierre");
    await page.getByTestId("cierre-dia-volver-athlete-btn").click();
    await expect(page.getByTestId("dias-repetibles")).toContainText("Repetible · 2× esta semana");
    await expect(page.getByTestId("empezar-dia-btn")).toContainText("Empezar Día 1");
    await expect(page.getByTestId("heroe-te-toca-hoy")).toContainText("Te toca hoy");

    // Vuelve la señal: la cola sube la sesión y, al releer, siguen siendo dos.
    await page.context().setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    const enServidor = async () => {
      const r = await page.request.get(`${STUB_URL}/rest/v1/registro_sesiones?select=id,dia_id,fecha,dia_sugerido_id,motivo_cambio_dia&dia_id=eq.${CORE}&fecha=gte.2026-11-16`);
      return (await r.json()) as { dia_sugerido_id: string | null; motivo_cambio_dia: string | null }[];
    };
    await expect.poll(async () => (await enServidor()).length, { timeout: 20_000 }).toBe(2);
    expect((await enServidor()).every((s) => !s.dia_sugerido_id && !s.motivo_cambio_dia)).toBe(true);
  });

  test("atleta: secuencia terminada con el repetible sin hacer → 2/3, sin «Semana completa» ni «Te toca hoy»", async ({ page }, info) => {
    await abrirInicio(page, [CORE], [sesion(1, D1), sesion(2, D2)]);
    await expect(page.getByTestId("heroe-te-toca-hoy")).toContainText("Próximo entrenamiento");
    await expect(page.getByTestId("tag-semana-completa")).toHaveCount(0);
    await expect(page.getByText("Te toca hoy")).toHaveCount(0);
    await expect(page.getByTestId("progreso-semana")).toContainText("2/3");
    await expect(page.getByTestId("dias-repetibles")).toContainText("Repetible · cuando quieras");
    await evidencia(page, info, "atleta-semana-completa");
  });

  test("atleta: dos sesiones del mismo repetible en el servidor llegan las dos a un teléfono nuevo", async ({ page }) => {
    await abrirInicio(page, [CORE], [sesion(1, D1), sesion(2, D2), sesion(3, CORE), sesion(4, CORE)]);
    await expect(page.getByTestId("progreso-semana")).toContainText("3/3");
    await expect(page.getByTestId("tag-semana-completa")).toBeVisible();
    await expect(page.getByTestId("dias-repetibles")).toContainText("Repetible · 2× esta semana");
  });

  test("atleta: todos repetibles → «Elegí tu día» y cada sesión suma al X/N visible", async ({ page }, info) => {
    await abrirInicio(page, [D1, D2, CORE], [sesion(1, D1), sesion(2, D1)]);
    await expect(page.getByTestId("heroe-elegi-tu-dia")).toContainText("Elegí tu día");
    await expect(page.getByText(/Te toca/)).toHaveCount(0);
    await expect(page.getByTestId("progreso-semana")).toContainText("2/3");
    await evidencia(page, info, "atleta-todos-repetibles");
    const desborda = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(desborda).toBe(false);
  });

  test("Studio: marcar «Repetible» se guarda y sigue marcado al reabrir, en el constructor y en el tablero", async ({ page }, info) => {
    test.setTimeout(120_000);
    const { db } = sembrar();
    // Sin page.route: responde guardar_rutina_con_arbol del stub, con el contrato de la migración.
    await prepararSesion(page);
    await publicar(page, db);
    await page.goto("/studio/rutinas");
    await esperarSeccionRevelada(page);
    await abrirRutinaDeAlumna(page);
    const m = builder(page);
    await expect(m.getByTestId("dia-repetible-icono")).toHaveCount(0);
    await m.getByTestId("dia-repetible-switch").check();
    await expect(m.getByTestId("dia-repetible-icono")).toHaveCount(1);
    await evidencia(page, info, "studio-constructor");
    await m.getByTestId("save-routine-to-supabase-btn").click();
    await expect(m).toBeHidden({ timeout: 15_000 });

    await page.reload();
    await esperarSeccionRevelada(page);
    await abrirRutinaDeAlumna(page);
    await expect(m.getByTestId("dia-repetible-switch")).toBeChecked();
    await m.getByTestId("view-mode-board-btn").click();
    await expect(page.getByTestId("board-day-chip-0").getByTestId("dia-repetible-icono")).toBeVisible();
    await expect(page.getByTestId("dia-repetible-switch")).toBeChecked();
    await evidencia(page, info, "studio-tablero");
  });
});
