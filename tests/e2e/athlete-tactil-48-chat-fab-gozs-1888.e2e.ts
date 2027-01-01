// GOZS-1888 (auditoría GOZS-1882): en la Athlete App a 390 px, «Registrar» de las series de aproximación,
// «Corregir serie» y «Agregar video» de las series registradas miden al menos 48×48 px, y en Inicio el botón
// flotante de chat no tapa «Empezar Día».
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import {
  APP_URL,
  EJ_BP,
  EJ_SQ,
  FIXTURE_BASE,
  STUB_URL,
  entrarADia1,
  prepararEntorno,
} from "./helpers/athlete-v7-recetas";

const MIN = 48;
const CAT_SQ = FIXTURE_BASE.ejercicios_en_rutina[0].ejercicio_id as string;

/** Sentadilla con barra y 55 kg de historial: la pantalla del ejercicio muestra las series de aproximación. */
function fixtureConAproximacion() {
  const f = structuredClone(FIXTURE_BASE);
  Object.assign(f.ejercicios.find((e: { id: string }) => e.id === CAT_SQ), { usa_barra: true });
  f.registro_series = f.registro_series.filter((r: { ejercicio_id: string }) => r.ejercicio_id !== CAT_SQ);
  const fecha = new Date(Date.UTC(2026, 10, 10, 21, 0, 0)).toISOString();
  const sesionId = "66666666-6666-4666-8666-666666666788";
  f.registro_sesiones.push({ ...f.registro_sesiones[0], id: sesionId, dia_id: f.dias_rutina[0].id, fecha, created_at: fecha, updated_at: fecha });
  for (let n = 1; n <= 4; n += 1) {
    f.registro_series.push({
      ...f.registro_series[0],
      id: `77777777-7777-4777-8777-${String(1888 + n).padStart(12, "0")}`,
      sesion_id: sesionId,
      ejercicio_id: CAT_SQ,
      numero_serie: n,
      peso_kg: 55,
      reps_hechas: 6,
      rpe_real: 8,
      set_type: "NORMAL",
      created_at: fecha,
      updated_at: fecha,
    });
  }
  return f;
}

async function conTelefono(browser: Browser, alto: number, fn: (page: Page) => Promise<void>) {
  const context = await browser.newContext({
    baseURL: APP_URL,
    viewport: { width: 390, height: alto },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  try {
    await fn(page);
  } finally {
    await page.request.delete(`${STUB_URL}/__e2e/fixtures`);
    await context.close();
  }
}

async function esperarAreaTactil(control: Locator, nombre: string) {
  await expect(control).toBeVisible();
  const caja = await control.boundingBox();
  expect(caja, `${nombre}: tiene caja`).not.toBeNull();
  expect(caja!.width, `${nombre}: ancho ${caja!.width}`).toBeGreaterThanOrEqual(MIN);
  expect(caja!.height, `${nombre}: alto ${caja!.height}`).toBeGreaterThanOrEqual(MIN);
}

async function registrarSerie(page: Page, ejId: string) {
  await page.getByTestId(`exercise-select-btn-${ejId}`).click();
  await page.getByTestId("registrar-serie-btn").click();
  const omitir = page.getByRole("button", { name: "Omitir" });
  if (await omitir.isVisible().catch(() => false)) await omitir.click();
  await page.getByTestId("volver-a-rutina-btn").click();
}

test.describe("GOZS-1888 · objetivos táctiles y botón de chat en Athlete", () => {
  test("aproximación: cada «Registrar» mide ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, 844, async (page) => {
      await entrarADia1(page, "light", { fixture: fixtureConAproximacion() });
      await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
      const seccion = page.getByTestId("warmup-sets-section");
      await expect(seccion).toBeVisible({ timeout: 15_000 });
      const botones = seccion.getByRole("button", { name: "Registrar", exact: true });
      const n = await botones.count();
      expect(n, "hay filas de aproximación").toBeGreaterThan(0);
      for (let i = 0; i < n; i++) {
        await botones.nth(i).scrollIntoViewIfNeeded();
        await esperarAreaTactil(botones.nth(i), `Registrar W${i + 1}`);
      }
    });
  });

  test("registradas: «Corregir serie» y «Agregar video» miden ≥ 48×48", async ({ browser }) => {
    await conTelefono(browser, 844, async (page) => {
      await entrarADia1(page, "light");
      await registrarSerie(page, EJ_BP);
      await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
      await expect(page.getByTestId("registradas")).toBeVisible();
      await page.getByTestId("registradas").scrollIntoViewIfNeeded();

      await esperarAreaTactil(page.getByRole("button", { name: /^Corregir serie 1 de / }), "Corregir serie");
      await esperarAreaTactil(page.getByRole("button", { name: "Agregar video a la serie 1" }), "Agregar video");
    });
  });

  /** ¿El botón de chat, visible, se superpone con «Empezar Día»? */
  async function chatTapaEmpezar(page: Page): Promise<string | null> {
    const empezar = page.getByTestId("empezar-dia-btn");
    const fab = page.getByTestId("athlete-chat-fab");
    if (!(await fab.isVisible())) return null;
    const a = (await empezar.boundingBox())!;
    const b = (await fab.boundingBox())!;
    const cruzan = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    return cruzan ? `empezar ${JSON.stringify(a)} · chat ${JSON.stringify(b)}` : null;
  }

  // «con recordatorio»: alumno sin peso corporal (como los usuarios del entorno local): la tarjeta del peso
  // baja el héroe hasta la franja del botón de chat; con scroll «Empezar Día» pasa por debajo del chat.
  const casos = [844, 664].flatMap((alto) => [
    { alto, recordatorio: false },
    { alto, recordatorio: true },
  ]);
  for (const { alto, recordatorio } of casos) {
    test(`Inicio a 390×${alto}${recordatorio ? " con recordatorio de peso" : ""}: el botón de chat no tapa «Empezar Día»`, async ({ browser }) => {
      await conTelefono(browser, alto, async (page) => {
        const fixture = structuredClone(FIXTURE_BASE);
        if (recordatorio) {
          fixture.alumnos[0].peso_corporal_kg = null;
          fixture.perfil.peso_corporal_kg = null;
        }
        await prepararEntorno(page, { tema: "light", fixture });
        await page.goto("/athlete");
        const empezar = page.getByTestId("empezar-dia-btn");
        const fab = page.getByTestId("athlete-chat-fab");
        await expect(empezar).toBeVisible({ timeout: 45_000 });
        await expect(fab).toBeVisible();
        await expect.poll(() => fab.evaluate((el) => el.getAnimations().length)).toBe(0);

        // En la carga.
        await expect.poll(() => chatTapaEmpezar(page)).toBeNull();

        // Con scroll, «Empezar Día» justo en la franja del chat (si el contenido deja bajarlo hasta ahí).
        const a = (await empezar.boundingBox())!;
        const b = (await fab.boundingBox())!;
        const delta = a.y + a.height / 2 - (b.y + b.height / 2);
        if (delta > 0) {
          await empezar.evaluate((el, dy) => {
            let p: HTMLElement | null = el.parentElement;
            while (p && !(p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
            (p ?? document.scrollingElement!).scrollBy(0, dy);
          }, delta);
          await expect.poll(async () => {
            const c = (await empezar.boundingBox())!;
            return Math.abs(c.y + c.height / 2 - (b.y + b.height / 2)) < 2;
          }, "«Empezar Día» quedó en la franja del chat").toBe(true);
          await expect.poll(() => chatTapaEmpezar(page)).toBeNull();
          // El chat se corre, no desaparece: al volver arriba está otra vez a mano.
          await empezar.evaluate((el) => {
            let p: HTMLElement | null = el.parentElement;
            while (p && !(p.scrollHeight > p.clientHeight && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement;
            (p ?? document.scrollingElement!).scrollTo(0, 0);
          });
          await expect(fab).toBeVisible();
          await expect.poll(() => chatTapaEmpezar(page)).toBeNull();
        }
      });
    });
  }
});
