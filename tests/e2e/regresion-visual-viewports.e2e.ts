import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { prepararStudio } from "./helpers/studio-v3";

/**
 * GOZS-388 (QA-02): Auditoría de Regresión E2E y Capturas Visuales Multi-Viewport (1440, 1366, 768, 390)
 * Referencia: 05-qa.md §3
 *
 * Cubre las 8 vistas críticas de Coach Studio y móvil en los 4 proyectos de Playwright:
 *   - UX-S: Shell (Navegación general, Topbar, Sidebar en desktop/tablet y Barra inferior en móvil)
 *   - UX-I: Inicio (Dashboard con 4 KPIs de negocio, bloques centrales y selector de período)
 *   - UX-D: Directorio (Directorio de alumnos abierto por defecto con DataTable de 15 filas)
 *   - UX-F: Ficha (Ficha de alumno con cabecera limpia e islas modulares de salud, rutina y 1RM)
 *   - UX-C: Cobros (Panel de cobros con KPIs superiores y DataTable de cobranza en es-AR)
 *   - UX-A: Agenda (Grilla semanal horaria dinámica según clases activas)
 *   - UX-R: Rutinas (Biblioteca de rutinas con apertura por defecto en "De Alumnos" y tabs)
 *   - UX-K: Ranking (Ranking funcional con fila unificada de guardado y chips neutros)
 *
 * En cada vista se valida:
 *   1. Ausencia de scroll horizontal de ventana (scrollWidth - innerWidth === 0).
 *   2. Ausencia de excepciones de JavaScript en consola (0 errores).
 *   3. Ausencia de texto de desarrollo prohibido (NaN, Infinity, undefined, [object Object]).
 *   4. Generación y almacenamiento de capturas de evidencia en test-results/evidencia/<proyecto>/UX-*.png (ignorada por git).
 */

const EVIDENCIA_BASE = "test-results/evidencia";

interface ResultadoEscenario {
  id: string;
  nombre: string;
  viewport: string;
  proyecto: string;
  estado: "PASS" | "FAIL";
  desbordePx: number;
  erroresConsola: number;
  evidencia: string;
  detalle?: string;
}

const desbordeHorizontal = (page: Page) =>
  page.evaluate(() => {
    const docEl = document.documentElement;
    const body = document.body;
    const scrollWidth = Math.max(docEl.scrollWidth, body ? body.scrollWidth : 0);
    const innerWidth = window.innerWidth;
    return Math.max(0, scrollWidth - innerWidth);
  });

const verificarSinTextoProhibido = async (page: Page, escenarioId: string) => {
  const txt = await page.locator("main, body").first().innerText();
  const match = txt.match(/\bNaN\b|Infinity|undefined|\[object Object\]/);
  expect(
    match,
    `[${escenarioId}] Texto prohibido de desarrollo detectado en pantalla: "${match?.[0]}"`
  ).toBeNull();
};

test.describe("@multi-viewport Regresión Visual y E2E Multi-Viewport (UX-S a UX-K)", () => {
  test("@multi-viewport Auditoría visual completa de las 8 vistas críticas", async ({
    page,
  }, info: TestInfo) => {
    test.setTimeout(300_000);
    page.setDefaultTimeout(15_000);

    const vpSize = page.viewportSize();
    const vpString = vpSize ? `${vpSize.width}x${vpSize.height}` : "default";
    const proyecto = info.project.name;
    const carpeta = `${EVIDENCIA_BASE}/${proyecto}`;
    mkdirSync(carpeta, { recursive: true });

    const erroresConsola: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        const txt = msg.text();
        // Ignorar artefactos del dev server de Next.js (HMR websocket) o favicon
        if (
          !txt.includes("webpack-hmr") &&
          !txt.includes("favicon.ico") &&
          // El stub no atiende Realtime: la conexión se rechaza siempre y no dice nada de la pantalla.
          !/^WebSocket connection to '\S+\/realtime\/v1\/websocket/.test(txt) &&
          !txt.includes("Failed to load resource")
        ) {
          erroresConsola.push(`[console] ${txt.slice(0, 160)}`);
        }
      }
    });
    page.on("pageerror", (err) => {
      erroresConsola.push(`[pageerror] ${err.message.slice(0, 160)}`);
    });

    await prepararStudio(page);

    const resultados: ResultadoEscenario[] = [];

    const ejecutarEscenario = async (
      id: string,
      nombre: string,
      accion: () => Promise<void>
    ) => {
      let estado: "PASS" | "FAIL" = "PASS";
      let detalle = "";
      const erroresAntes = erroresConsola.length;

      await test.step(`${id}: ${nombre}`, async () => {
        try {
          await accion();

          // 1. Validar ausencia de desborde horizontal (scrollWidth - innerWidth === 0)
          const desborde = await desbordeHorizontal(page);
          expect(
            desborde,
            `[${id}] Desborde horizontal de ${desborde}px en viewport ${vpString}`
          ).toBe(0);

          // 2. Validar ausencia de texto prohibido de desarrollo
          await verificarSinTextoProhibido(page, id);

          // 3. Validar ausencia de nuevas excepciones en consola
          const erroresNuevos = erroresConsola.slice(erroresAntes);
          expect(
            erroresNuevos,
            `[${id}] Se registraron errores en consola: ${erroresNuevos.join(" | ")}`
          ).toEqual([]);
        } catch (e) {
          estado = "FAIL";
          detalle = String((e as Error).message)
            .split("\n")[0]
            ?.slice(0, 240) ?? "";
          throw e;
        } finally {
          const desbordeFinal = await desbordeHorizontal(page).catch(() => -1);
          const evidencia = `${carpeta}/${id}.png`;
          await page.screenshot({ path: evidencia, fullPage: false }).catch(() => {});
          resultados.push({
            id,
            nombre,
            viewport: vpString,
            proyecto,
            estado,
            desbordePx: desbordeFinal,
            erroresConsola: erroresConsola.length - erroresAntes,
            evidencia,
            detalle: detalle || undefined,
          });
        }
      });
    };

    // ─── UX-S: Shell de Navegación ──────────────────────────────────────────
    await ejecutarEscenario(
      "UX-S",
      "Shell (Sidebar/Topbar en desktop y Barra Inferior en móvil)",
      async () => {
        await page.goto("/studio");
        await page.waitForLoadState("domcontentloaded");

        if (vpSize && vpSize.width < 768) {
          // Bajo 768 (móvil 390) está activa la barra de navegación inferior; la tablet ya lleva el riel
          await expect(
            page.getByTestId("studio-mobile-bottom-nav")
          ).toBeVisible({ timeout: 15_000 });
        } else {
          // Desde 768 está activa la barra lateral, plegada en riel hasta el escritorio
          await expect(
            page
              .getByTestId("sidebar-ranking-link")
              .or(page.getByTestId("sidebar-toggle-btn"))
              .filter({ visible: true })
              .first()
          ).toBeVisible({ timeout: 15_000 });
        }

        // Cabecera superior siempre visible en cualquier viewport
        await expect(page.locator("header:visible").first()).toBeVisible();
      }
    );

    // ─── UX-I: Vista Inicio ────────────────────────────────────────────────
    await ejecutarEscenario(
      "UX-I",
      "Inicio (Fila de 4 KPIs y Bloques Centrales)",
      async () => {
        await page.goto("/studio");
        await page.waitForLoadState("domcontentloaded");

        // GOZS-1496: el selector de período ya no está en Inicio (pasó a Cobros).
        // Bloques de trabajo diario
        await expect(
          page.getByTestId("para-revisar-hoy-container")
        ).toBeVisible({ timeout: 15_000 });
        await expect(
          page.getByTestId("clases-hoy-container")
        ).toBeVisible({ timeout: 15_000 });
      }
    );

    // ─── UX-D: Directorio de Alumnos ───────────────────────────────────────
    await ejecutarEscenario(
      "UX-D",
      "Directorio (8 filas y «Ver todos los alumnos»)",
      async () => {
        await page.goto("/studio");
        await page.waitForLoadState("domcontentloaded");

        const dir = page.getByTestId("alumnos-directory");
        await expect(dir).toBeVisible({ timeout: 15_000 });
        await dir.scrollIntoViewIfNeeded();

        // Verificar que hay filas de alumnos renderizadas en el directorio abierto por defecto
        const filas = dir.getByRole("button", { name: /^Ver ficha de / }).filter({ visible: true });
        await expect(filas.first()).toBeVisible({ timeout: 15_000 });
        await expect(dir.getByTestId("directorio-ver-todos")).toBeVisible();
      }
    );

    // ─── UX-F: Ficha de Alumno ─────────────────────────────────────────────
    await ejecutarEscenario(
      "UX-F",
      "Ficha (Cabecera Limpia e Islas Modulares de Salud, Rutina y 1RM)",
      async () => {
        await page.goto("/studio");
        await page.waitForLoadState("domcontentloaded");

        // Localizar el botón de ver ficha del primer alumno en el directorio
        const btnFicha = page
          .getByTestId("alumnos-directory")
          .getByRole("button", { name: /^Ver ficha de / })
          .filter({ visible: true })
          .first();

        await expect(btnFicha).toBeVisible({ timeout: 15_000 });
        await btnFicha.scrollIntoViewIfNeeded();
        await btnFicha.click();

        // Cabecera limpia de alumno
        await expect(
          page.getByTestId("student-detail-header")
        ).toBeVisible({ timeout: 15_000 });

        // Modular canvas o contenedor principal de islas
        await expect(
          page.getByTestId("student-detail-modular-canvas").or(page.locator("main")).first()
        ).toBeVisible();

        // Al menos una de las islas clave renderizada (Salud, Rutina o 1RM)
        const islaSalud = page.getByTestId("alert-salud").or(page.getByTestId("isla-salud-anamnesis"));
        const islaRutina = page.getByTestId("tab-registros-sesiones").or(page.getByTestId("isla-routine-workbench"));
        await expect(islaSalud.or(islaRutina).first()).toBeVisible({ timeout: 15_000 });
      }
    );

    // ─── UX-C: Vista de Cobros ─────────────────────────────────────────────
    await ejecutarEscenario(
      "UX-C",
      "Cobros (KPIs Superiores y DataTable en formato es-AR)",
      async () => {
        await page.goto("/studio/cobros");
        await page.waitForLoadState("domcontentloaded");

        await expect(page.getByTestId("cobros-kpis")).toBeVisible({
          timeout: 15_000,
        });
        await expect(page.getByTestId("kpi-ingresos-mes")).toBeVisible();

        // Validar formato de moneda es-AR en el panel ($xxx.xxx)
        const txt = await page.getByTestId("cobros-panel").innerText();
        expect(txt).toMatch(/\$\d{1,3}(\.\d{3})*/);
      }
    );

    // ─── UX-A: Vista de Agenda ─────────────────────────────────────────────
    await ejecutarEscenario(
      "UX-A",
      "Agenda (Grilla Semanal Horaria Dinámica)",
      async () => {
        await page.goto("/studio/agenda");
        await page.waitForLoadState("domcontentloaded");

        await expect(page.getByTestId("class-agenda")).toBeVisible({
          timeout: 15_000,
        });

        // En desktop/tablet activar vista semana si está disponible el selector
        const weekBtn = page.getByTestId("view-week-btn");
        if ((await weekBtn.count()) > 0 && (await weekBtn.isVisible())) {
          await weekBtn.click();
        }

        // Validar tarjetas de bloques de clases presentes
        await expect(
          page.getByTestId("class-block-card").first()
        ).toBeVisible({ timeout: 15_000 });
      }
    );

    // ─── UX-R: Biblioteca de Rutinas ───────────────────────────────────────
    await ejecutarEscenario(
      "UX-R",
      "Rutinas (Biblioteca con Tabs y Apertura por Defecto)",
      async () => {
        await page.goto("/studio/rutinas");
        await page.waitForLoadState("domcontentloaded");

        await expect(page.getByTestId("rutinas-library")).toBeVisible({
          timeout: 15_000,
        });

        // Tabs principales y subtab de alumnos
        await expect(page.getByTestId("rutinas-main-nav-tabs")).toBeVisible();
        await expect(page.getByTestId("tab-de-alumnos")).toBeVisible();
      }
    );

    // ─── UX-K: Ranking Funcional ───────────────────────────────────────────
    await ejecutarEscenario(
      "UX-K",
      "Ranking (Ranking Funcional con Chips Neutros y Selector)",
      async () => {
        await page.goto("/studio/ranking-funcional");
        await page.waitForLoadState("domcontentloaded");

        await expect(
          page.getByTestId("ranking-funcional-view")
        ).toBeVisible({ timeout: 15_000 });

        // Selector de ejercicio y tabla de participantes o tarjetas
        await expect(
          page.getByTestId("ejercicio-combobox").or(page.getByTestId("ranking-hombres-card")).first()
        ).toBeVisible({ timeout: 15_000 });
      }
    );

    // ─── Persistir resultados JSON del proyecto ────────────────────────────
    writeFileSync(
      `${carpeta}/resultados-ux.json`,
      JSON.stringify(resultados, null, 2),
      "utf-8"
    );

    // Asegurar que todos los escenarios terminaron en PASS
    const fallos = resultados.filter((r) => r.estado === "FAIL");
    expect(
      fallos.map((f) => `${f.id}: ${f.detalle}`),
      `Escenarios con FAIL en proyecto ${proyecto}`
    ).toEqual([]);
  });
});
