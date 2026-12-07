import type { Page } from "@playwright/test";
import {
  STUDIO_COACH_ID,
  construirFixturesStudio,
  type OpcionesFixturesStudio,
  type StudioFixturesBundle,
} from "./studio-fixtures";

export { construirFixturesStudio, STUDIO_COACH_ID, type StudioFixturesBundle };

export const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
export const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";
const COACH_ID = STUDIO_COACH_ID;

export type TemaStudio = "light" | "dark";

/**
 * Rutas de Coach Studio y el lote de la revisión v3 al que pertenece cada una.
 * `listo` pasa a `true` en el PR que migra ese lote: desde ahí el contrato
 * (tests/e2e/studio-v3-contrato.e2e.ts) se exige completo en esa ruta.
 */
export const RUTAS_STUDIO: ReadonlyArray<{ ruta: string; lote: string; listo: boolean }> = [
  { ruta: "/studio", lote: "L02", listo: false },
  { ruta: "/studio/cobros", lote: "L05", listo: false },
  { ruta: "/studio/agenda", lote: "L06", listo: false },
  { ruta: "/studio/rutinas", lote: "L07", listo: false },
  { ruta: "/studio/ranking-funcional", lote: "L09", listo: false },
  { ruta: "/studio/metricas", lote: "L09", listo: false },
  { ruta: "/studio/ingresos", lote: "L09", listo: false },
  { ruta: "/studio/dashboard", lote: "L09", listo: false },
  { ruta: "/studio/documentacion", lote: "L09", listo: false },
  { ruta: "/studio/auditoria", lote: "L09", listo: false },
];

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

/**
 * Sesión de coach, datos útiles de todas las pantallas de Studio en el stub (`/__e2e/fixtures`)
 * y tema fijado antes de cargar la app. Si la receta fijó `page.clock.setFixedTime(...)`, toma esa
 * fecha automáticamente para alinear agenda, vencimientos e historial.
 */
export async function prepararStudio(
  page: Page,
  tema: TemaStudio = "light",
  opciones: OpcionesFixturesStudio = {},
): Promise<StudioFixturesBundle> {
  let fechaRef = opciones.fechaRef;
  if (!fechaRef) {
    try {
      const browserNow = await page.evaluate(() => Date.now());
      if (typeof browserNow === "number" && Number.isFinite(browserNow)) {
        fechaRef = new Date(browserNow);
      }
    } catch {
      // Fallback a la fecha del proceso si la página aún no está lista para evaluate
    }
  }

  const bundle = construirFixturesStudio({ ...opciones, fechaRef });

  await page.request.put(`${STUB_URL}/__e2e/fixtures`, {
    data: bundle.fixtures,
  });
  await page.context().addCookies([
    { name: "sb-localhost-auth-token", value: `base64-${b64url(SESSION_COOKIE)}`, url: APP_URL },
  ]);
  await page.addInitScript(
    ({ planes, tema, clases, reservasAgenda }) => {
      window.localStorage.setItem("gozster-dev-mode", "false");
      window.localStorage.setItem("gozster-theme", tema);
      window.localStorage.setItem(
        "gozster-cobros",
        JSON.stringify({ state: { filtroEstado: "TODOS", planes }, version: 0 }),
      );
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
    {
      planes: bundle.planesMembresia,
      tema,
      clases: bundle.clases,
      reservasAgenda: bundle.reservasAgenda,
    },
  );

  return bundle;
}

/** Abre una ruta de Studio y espera a que el armazón y las fuentes estén listos. */
export async function abrirStudio(page: Page, ruta: string): Promise<void> {
  await page.goto(`${APP_URL}${ruta}`);
  await page.locator(".theme-studio[data-v3]").first().waitFor({ state: "attached" });
  await page.locator("main").first().waitFor({ state: "visible" });
  await page.evaluate(() => document.fonts.ready);
}

/** Valor de una propiedad personalizada en la raíz del ámbito de Studio v3. */
export async function tokenStudio(page: Page, nombre: string): Promise<string> {
  return page.evaluate(
    (n) =>
      getComputedStyle(document.querySelector(".theme-studio[data-v3]")!)
        .getPropertyValue(n)
        .trim()
        .toUpperCase(),
    nombre,
  );
}

/** Píxeles que el documento excede a la ventana en horizontal (0 = sin desborde). */
export async function desbordeHorizontal(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.max(0, document.documentElement.scrollWidth - window.innerWidth),
  );
}

/** Animaciones y transiciones vivas en el documento, con su nombre y el elemento que las lleva. */
export async function animacionesVivas(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    document.getAnimations().map((a) => {
      const el = (a.effect as KeyframeEffect | null)?.target as Element | null;
      const nombre =
        (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? "animación";
      return `${nombre} @ ${el?.tagName.toLowerCase() ?? "?"}${el?.id ? `#${el.id}` : ""}`;
    }),
  );
}

/**
 * Controles interactivos visibles cuya área de toque queda por debajo de `minimo` px
 * en alto o en ancho. Solo tiene sentido con puntero táctil (proyectos mobile y tablet).
 */
export async function controlesBajoMinimo(page: Page, minimo = 44): Promise<string[]> {
  return page.evaluate((min) => {
    const sel =
      'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="checkbox"]';
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (r.width === 0 || r.height === 0 || cs.visibility === "hidden" || cs.display === "none") continue;
      if (el.closest('[aria-hidden="true"], [inert]')) continue;
      // Enlaces dentro de un párrafo: la excepción «en línea» de WCAG 2.5.8.
      if (el.tagName === "A" && cs.display === "inline") continue;
      if (r.height < min - 0.5 || r.width < min - 0.5) {
        const id = el.getAttribute("data-testid") ?? el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 24) ?? "";
        out.push(`${el.tagName.toLowerCase()}[${id}] ${Math.round(r.width)}×${Math.round(r.height)}`);
      }
    }
    return out;
  }, minimo);
}
