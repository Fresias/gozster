import { expect, test, type Page } from "@playwright/test";
import { esperarSeccionRevelada } from "./helpers/studio-v3";
import {
  STUDIO_COACH_ID,
  construirFixturesStudio,
  type StudioFixturesBundle,
} from "./helpers/studio-fixtures";
import { buscadorEncabezado, menuCuenta, resultadoBuscador, VIDRIO } from "./helpers/vidrio";

/**
 * GOZS-390: Auditoría E2E de Shell, Inicio, Directorio Abierto y Layout Ficha (UX-S, UX-I, UX-D)
 * Referencia: 02-vistas.md §1, §2, §3, §4, 05-qa.md §3
 *
 * Criterios de Aceptación (Gherkin):
 * - GIVEN el recorrido de Shell, Inicio y Directorio en desktop (1440px) y mobile (390px)
 * - WHEN se ejecutan los tests E2E de navegación, filtros y apertura de ficha
 * - THEN todos los specs pasan en verde con 100% de éxito
 * - AND no se detecta scroll horizontal ni etiquetas técnicas de desarrollo
 * - AND se verifica que el gate completo (npm test && npm run typecheck && npm run lint && npm run build) es 100% exitoso
 */

const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const COACH_ID = STUDIO_COACH_ID;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const SESSION_COOKIE = {
  access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
    sub: COACH_ID,
    exp: 4102444800,
    role: "authenticated",
  })}.sig`,
  refresh_token: "e2e-refresh",
  expires_at: 4102444800,
  expires_in: 3600,
  token_type: "bearer",
  user: {
    id: COACH_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "coach-e2e@gozster.test",
    app_metadata: {},
    user_metadata: {},
  },
};

async function prepararSesionCoach(page: Page): Promise<StudioFixturesBundle> {
  const bundle = construirFixturesStudio();
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: bundle.fixtures,
  });

  await page.context().addCookies([
    {
      name: "sb-localhost-auth-token",
      value: `base64-${b64url(SESSION_COOKIE)}`,
      url: APP_URL,
    },
  ]);

  // Nota: /studio lee 'Clases de hoy' desde useClasesStore sin cargar agenda en frío;
  // hidratamos el caché persistido con las mismas clases sembradas en el stub.
  await page.addInitScript(
    ({ clases, reservasAgenda }) => {
      if (!window.localStorage.getItem("gozster-clases")) {
        window.localStorage.setItem(
          "gozster-clases",
          JSON.stringify({
            state: {
              vista: "semana",
              clases,
              agendaReservas: reservasAgenda,
            },
            version: 3,
          }),
        );
      }
    },
    { clases: bundle.clases, reservasAgenda: bundle.reservasAgenda },
  );

  return bundle;
}

async function verificarSinScrollHorizontal(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow, `Desborde horizontal detectado (${overflow}px)`).toBeLessThanOrEqual(1);
}

async function verificarSinRuidoTecnico(page: Page) {
  const txt = await page.locator("body").innerText();
  const etiquetasProhibidas = ["ADR-002", "Columna Matriz", "Touch targets", "Cuadro 1.1"];
  for (const etiqueta of etiquetasProhibidas) {
    expect(txt, `Etiqueta técnica prohibida detectada: ${etiqueta}`).not.toContain(etiqueta);
  }
  const errorJs = txt.match(/\bNaN\b|\bundefined\b|\[object Object\]/);
  expect(errorJs, `Texto JavaScript inválido detectado: ${errorJs?.[0]}`).toBeNull();
}

// ─────────────────────────────────────────────────────────────────────────────
// SUITE DESKTOP (1440px)
// ─────────────────────────────────────────────────────────────────────────────
test.describe("GOZS-390: Auditoría E2E Desktop (1440px) - Shell, Inicio, Directorio y Ficha", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("1. Shell (UX-S): Navegación completa, buscador rápido ⌘K y único 'Cerrar sesión'", async ({
    page,
  }) => {
    const bundle = await prepararSesionCoach(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    await page.waitForLoadState("domcontentloaded");

    // A. Único botón 'Cerrar sesión' dentro del menú de cuenta desplegable
    const accountMenu = page.getByTestId("studio-account-menu");
    await expect(accountMenu).toBeVisible({ timeout: 45_000 });
    // Studio v3 (K11, K0 i): «Cerrar sesión» es un ítem del menú de cuenta y el menú se dibuja en la capa
    // `#s-capas`, fuera de la barra lateral (así el riel no lo recorta).
    const logoutBtns = page.locator('[role="menuitem"][aria-label="Cerrar sesión"]');
    // Con vidrio el menú se monta recién al abrirse.
    await expect(logoutBtns).toHaveCount(VIDRIO ? 0 : 1);
    const accountTrigger = accountMenu.getByRole("button", { name: /Menú de cuenta/i });
    await expect(accountTrigger).toHaveAttribute("aria-expanded", "false");
    await accountTrigger.click();
    await expect(accountTrigger).toHaveAttribute("aria-expanded", "true");
    await expect(menuCuenta(page).getByRole("menuitem", { name: /Cerrar sesión/i })).toBeVisible();
    await expect(logoutBtns).toHaveCount(1);

    // B. Sidebar agrupado en secciones lógicas
    await expect(page.getByTestId("sidebar-routine-builder-btn")).toBeVisible();
    await expect(page.getByTestId("sidebar-ranking-link")).toBeVisible();
    await expect(page.getByTestId("sidebar-cobros-link")).toBeVisible();
    await expect(page.getByTestId("sidebar-metricas-link")).toBeVisible();

    // C. Buscador rápido ⌘K: enfoca, filtra y navega al presionar Enter
    const quickSearch = buscadorEncabezado(page);
    await expect(quickSearch).toBeVisible();
    await quickSearch.click();
    await quickSearch.fill("Lucas");

    // Aparece resultado de búsqueda rápida
    const searchResult = resultadoBuscador(page, { id: bundle.ids.lucasId, nombre: "Lucas Giménez" });
    await expect(searchResult).toBeVisible({ timeout: 5_000 });

    // Presionar Enter abre la ficha de Lucas Giménez
    await page.keyboard.press("Enter");
    const studentHeader = page.getByTestId("student-detail-header");
    await expect(studentHeader).toBeVisible({ timeout: 15_000 });
    await expect(studentHeader).toContainText("Lucas Giménez");

    // Volver a inicio
    await page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn").click();
    await expect(page.getByTestId("alumnos-directory")).toBeVisible({ timeout: 15_000 });

    // D. Ausencia de scroll horizontal y ruido técnico
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);
  });

  test("2. Inicio (UX-I): Fila de 4 KPIs reactiva a período, 'Para revisar hoy' y 'Clases de hoy'", async ({
    page,
  }) => {
    await prepararSesionCoach(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    // A. Fila de 4 KPIs
    const kpiCobrado = page.getByTestId("kpi-cobrado");
    const kpiActivos = page.getByTestId("kpi-alumnos-al-dia");
    const kpiSinRutina = page.getByTestId("kpi-sin-rutina");
    const kpiSinEntrenar = page.getByTestId("kpi-sin-entrenar");

    await expect(kpiCobrado).toBeVisible({ timeout: 45_000 });
    await expect(kpiCobrado).toContainText("$800.000");
    await expect(kpiActivos).toContainText("32 de 40");
    await expect(kpiSinRutina).toContainText("4");
    await expect(kpiSinEntrenar).toContainText("Sin entrenar");

    // B. GOZS-1496: Inicio muestra solo el mes en curso; el selector de período vive en Cobros.
    await expect(page.getByTestId("selector-periodo")).toHaveCount(0);

    // C. Bloque 'Para revisar hoy' con orden prioritario de alertas
    const paraRevisar = page.getByTestId("para-revisar-hoy-container");
    await expect(paraRevisar).toBeVisible();
    await expect(page.getByTestId("revisar-item-molestia").first()).toBeVisible();

    // D. Bloque 'Clases de hoy'; escribirle a quien no entrena está en «Para revisar hoy»
    const clasesHoy = page.getByTestId("clases-hoy-container");
    await expect(clasesHoy).toBeVisible();
    await expect(page.getByTestId("clase-hoy-card").first()).toBeVisible();
    await expect(page.getByTestId("clases-hoy-nueva")).toHaveAttribute("href", "/studio/agenda");
    await page.getByTestId("revisar-filtro-sin_entrenar").click();
    await expect(paraRevisar.getByTestId("revisar-item-sin-entrenar").first()).toBeVisible();
    await expect(paraRevisar.getByTestId("revisar-accion-sin_entrenar").first()).toBeVisible();

    // E. Ausencia de scroll horizontal y ruido técnico
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);
  });

  test("3. Directorio (UX-D): primera página de la base, filtros de toolbar y badges semánticos", async ({
    page,
  }) => {
    await prepararSesionCoach(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    // A. Directorio siempre abierto, con 8 filas y la cuenta de la base; el resto se ve en Alumnos.
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible({ timeout: 45_000 });

    const tableRows = directorio.locator("tbody tr");
    const mostrando = directorio.getByTestId("directorio-mostrando");
    await expect(tableRows).toHaveCount(8);
    await expect(mostrando).toHaveText("Mostrando 8 de 40");

    // B. Sin paginador ni botón para sumar filas: la salida es «Ver todos los alumnos».
    await expect(page.getByRole("button", { name: "Página siguiente" })).toHaveCount(0);
    await expect(directorio.getByRole("button", { name: "Ver más alumnos" })).toHaveCount(0);

    // C. Toolbar unificada: buscador en vivo
    const searchInput = directorio.getByPlaceholder("Buscar alumno", { exact: true });
    await searchInput.fill("Facundo Medina");
    await expect(directorio.locator("tbody tr")).toHaveCount(1);
    await expect(directorio).toContainText("Facundo Medina");
    await searchInput.fill("");
    await expect(tableRows).toHaveCount(8);

    // D. Filtros por estado de cuota ("Al día", "Todos")
    const btnAlDia = page.getByTestId("chip-filtro-al-dia");
    await expect(btnAlDia).toContainText(/Al día\s*32/i);
    await btnAlDia.click();
    // El chip filtra en la base: el pie dice los 32 al día.
    await expect(mostrando).toHaveText("Mostrando 8 de 32");
    await expect(tableRows).toHaveCount(8);

    const btnTodos = page.getByTestId("chip-filtro-todos");
    await expect(btnTodos).toContainText(/Todos\s*40/i);
    await btnTodos.click();
    await expect(mostrando).toHaveText("Mostrando 8 de 40");

    // E. Badges semánticos con texto legible
    await expect(page.getByTestId("columna-cuota-actividad").first()).toBeVisible();
    await expect(directorio.locator("tbody").getByText("Funcional").first()).toBeVisible();

    // F. Ausencia de scroll horizontal y ruido técnico
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);

    // G. Los 40 están en Alumnos, a un toque y con el mismo filtro
    await btnAlDia.click();
    await expect(mostrando).toHaveText("Mostrando 8 de 32");
    await directorio.getByTestId("directorio-ver-todos").click();
    await expect(page).toHaveURL(/\/studio\/alumnos\?pago=al_dia$/, { timeout: 30_000 });
    const filasGestion = page.locator('[data-testid^="gestion-fila-"]');
    await expect(filasGestion).toHaveCount(10, { timeout: 30_000 });
    for (const total of [20, 30, 32]) {
      await page.getByTestId("gestion-cargar-mas").click();
      await expect(filasGestion).toHaveCount(total);
    }
    await expect(page.getByTestId("gestion-cargar-mas")).toHaveCount(0);
  });

  test("4. Ficha (UX-Ficha Base): Cabecera limpia con 'Enviar mensaje', menú ⋯ y layout 2 columnas", async ({
    page,
  }) => {
    await prepararSesionCoach(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);

    // A. Abrir ficha del primer alumno
    const directorio = page.getByTestId("alumnos-directory");
    await expect(directorio).toBeVisible({ timeout: 45_000 });
    const primerAlumnoBtn = directorio.locator("tbody tr button").first();
    await primerAlumnoBtn.click();

    // B. Cabecera limpia: único botón con variante primaria
    const header = page.getByTestId("student-detail-header");
    await expect(header).toBeVisible({ timeout: 15_000 });

    const btnEnviarMensaje = page.getByTestId("enviar-mensaje-btn");
    await expect(btnEnviarMensaje).toBeVisible();
    await expect(btnEnviarMensaje).toContainText("Enviar mensaje");
    // Variante primaria: fondo primario
    if (VIDRIO) {
      const [fondo, primario] = await btnEnviarMensaje.evaluate((el) => {
        const muestra = document.createElement("i");
        muestra.style.background = "var(--s-primary)";
        el.parentElement!.append(muestra);
        const par = [getComputedStyle(el).backgroundColor, getComputedStyle(muestra).backgroundColor];
        muestra.remove();
        return par;
      });
      expect(fondo).toBe(primario);
    } else {
      expect(await btnEnviarMensaje.getAttribute("class")).toContain("bg-primary");
    }

    // C. Acciones secundarias en outline
    await expect(page.getByRole("navigation", { name: "Ruta de navegación" }).getByRole("button", { name: "Alumnos" })).toBeVisible();
    await expect(page.getByTestId("btn-asignar-rutina")).toBeVisible();

    // D. Menú ⋯ desplegable con acciones accesibles
    const menuTrigger = page.getByTestId("student-header-menu-trigger");
    await expect(menuTrigger).toBeVisible();
    await menuTrigger.click();

    await expect(page.getByTestId("student-menu-editar-perfil")).toBeVisible();
    await expect(page.getByTestId("student-menu-registrar-pago")).toBeVisible();
    await expect(page.getByTestId("student-menu-exportar-ficha")).toBeVisible();

    // E. Layout predeterminado en 2 columnas y canvas modular
    const canvas = page.getByTestId("student-detail-modular-canvas");
    await expect(canvas).toBeVisible();

    // F. Botón '← Volver' regresa limpiamente al directorio
    await page.getByTestId("student-detail-header").getByTestId("ficha-volver-btn").click();
    await expect(directorio).toBeVisible({ timeout: 15_000 });

    // G. Ausencia de scroll horizontal y ruido técnico
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// SUITE MOBILE (390px - Pixel 7)
// ─────────────────────────────────────────────────────────────────────────────
test.describe("GOZS-390: Auditoría E2E Mobile (390px) @mobile", () => {
  test.afterEach(async ({ request }) => {
    await request.delete(`${STUB_URL}/__e2e/fixtures`).catch(() => {});
  });

  test("5. Mobile (UX-S / UX-I): Barra inferior de 5 accesos, sin FAB superpuesto y cero desborde @mobile", async ({
    page,
  }) => {
    await prepararSesionCoach(page);
    await page.goto("/studio");
    await esperarSeccionRevelada(page);
    await page.waitForLoadState("domcontentloaded");

    // A. Barra inferior móvil visible con 5 accesos
    const bottomNav = page.getByTestId("studio-mobile-bottom-nav");
    await expect(bottomNav).toBeVisible({ timeout: 45_000 });

    await expect(bottomNav.getByRole("link", { name: "Inicio" })).toBeVisible();
    await expect(bottomNav.getByRole("link", { name: "Alumnos" })).toBeVisible();
    await expect(bottomNav.getByRole("link", { name: "Agenda" })).toBeVisible();
    await expect(bottomNav.getByRole("button", { name: "Mensajes" })).toBeVisible();
    await expect(bottomNav.getByRole("button", { name: "Más" })).toBeVisible();

    // B. FAB oculto en viewports móviles
    const chatFab = page.locator('aside[aria-label="Acceso flotante a mensajería"]');
    await expect(chatFab).toBeHidden();

    // C. Cero scroll horizontal en mobile 390px
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);

    // D. Directorio accesible en mobile y apertura de ficha. GOZS-1746: en el celular la lista de
    // alumnos vive solo en la pestaña Alumnos (Inicio muestra «Qué hacer»).
    await expect(page.getByTestId("alumnos-directory")).toHaveCount(0);
    await bottomNav.getByRole("link", { name: "Alumnos" }).click();
    const directorio = page.getByTestId("gestion-movil");
    await expect(directorio).toBeVisible({ timeout: 45_000 });
    const primerAlumnoBtn = directorio.getByRole("button", { name: /^Ver ficha de / }).first();
    await primerAlumnoBtn.click();

    // Ficha cargada en móvil sin desborde
    await expect(page.getByTestId("student-detail-header")).toBeVisible({ timeout: 15_000 });
    await verificarSinScrollHorizontal(page);
    await verificarSinRuidoTecnico(page);
  });
});
