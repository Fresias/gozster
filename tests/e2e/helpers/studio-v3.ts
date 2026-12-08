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
  { ruta: "/studio", lote: "L02", listo: true },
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
  await page.locator("main .s-carga").waitFor({ state: "detached" });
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

/** Una animación o transición viva, con la curva que de verdad usa el navegador. */
/**
 * Un token de movimiento como lo resuelve el navegador en el perfil de velocidad activo.
 * Los tokens se escriben `calc(N * var(--s-t))`: el valor de la propiedad personalizada no trae
 * milisegundos, así que se lee con un elemento sonda. `ms` es NaN si el token es solo una curva.
 */
export async function tokenMovimiento(page: Page, nombre: string): Promise<{ ms: number; curva: string; declarado: string }> {
  return page.evaluate((n) => {
    const raiz = document.querySelector(".theme-studio[data-v3]")!;
    const declarado = getComputedStyle(raiz).getPropertyValue(n).trim();
    const soloCurva = /^(cubic-bezier\([^)]*\)|linear|ease(-in|-out|-in-out)?)$/.test(declarado);
    const sonda = document.createElement("span");
    sonda.style.transition = soloCurva ? `opacity 1ms var(${n})` : `opacity var(${n})`;
    raiz.appendChild(sonda);
    const cs = getComputedStyle(sonda);
    const d = cs.transitionDuration.trim();
    const curva = cs.transitionTimingFunction.replace(/\s+/g, "").toLowerCase();
    sonda.remove();
    const num = parseFloat(d);
    const ms = soloCurva ? NaN : Math.round((d.endsWith("ms") ? num : num * 1000) * 100) / 100;
    return { ms, curva, declarado };
  }, nombre);
}

/** Perfil de velocidad activo en el ámbito de Studio y su escala. */
export async function perfilMovimiento(page: Page): Promise<{ perfil: string; escala: number }> {
  return page.evaluate(() => {
    const raiz = document.querySelector<HTMLElement>(".theme-studio[data-v3]")!;
    return {
      perfil: raiz.dataset.motion ?? "fast",
      escala: Number(getComputedStyle(raiz).getPropertyValue("--s-mo-escala").trim()),
    };
  });
}

export type MedidaMovimiento = {
  tipo: "animacion" | "transicion";
  nombre: string;
  sobre: string;
  duracionMs: number;
  retrasoMs: number;
  relleno: string;
  iteraciones: number | "infinito";
  curva: string;
  curvaToken: string;
  propiedades: string[];
};

/**
 * Corre `accion` (código que se evalúa dentro de la página) y devuelve las animaciones y transiciones
 * vivas dentro de `raiz` dos cuadros después. La curva es la del fotograma clave en una animación y la
 * del efecto en una transición: `getTiming().easing` de una animación CSS siempre dice `linear`.
 */
export async function medirAnimaciones(page: Page, accion: string, raiz: string): Promise<MedidaMovimiento[]> {
  return page.evaluate(
    async ({ accion, raiz }) => {
      const cuadro = () => new Promise((r) => requestAnimationFrame(() => r(null)));
      const ambito = document.querySelector(".theme-studio[data-v3]")!;
      const estilo = getComputedStyle(ambito);
      const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();
      const curvas: Record<string, string> = {};
      for (const t of ["--s-ease-entra", "--s-ease-sale", "--s-ease-std"]) curvas[norm(estilo.getPropertyValue(t))] = t;
      for (const t of ["--s-mo-espacial-rapido", "--s-mo-espacial", "--s-mo-espacial-lento", "--s-mo-efecto-rapido", "--s-mo-efecto", "--s-mo-efecto-lento"]) {
        const m = estilo.getPropertyValue(t).match(/cubic-bezier\([^)]*\)/);
        if (m) curvas[norm(m[0])] = `${t} (curva)`;
      }
      curvas["linear"] = "linear";
      // eslint-disable-next-line no-new-func
      await new Function(`return (async () => { ${accion} })()`)();
      let nodo: Element | null = null;
      for (let i = 0; i < 30 && !nodo; i += 1) {
        await cuadro();
        nodo = document.querySelector(raiz);
      }
      await cuadro();
      if (!nodo) return [];
      const nombreDe = (el: Element, pseudo: string | null) => {
        const id = el.getAttribute("data-testid");
        const clases = [...el.classList].filter((c) => c.startsWith("s-")).slice(0, 3).join(".");
        return `${el.tagName.toLowerCase()}${id ? `[${id}]` : ""}${clases ? `.${clases}` : ""}${pseudo ?? ""}`;
      };
      const salida = [];
      for (const a of document.getAnimations()) {
        const efecto = a.effect as KeyframeEffect | null;
        const blanco = efecto?.target;
        if (!efecto || !blanco || !(nodo.contains(blanco) || blanco === nodo)) continue;
        const t = efecto.getComputedTiming();
        const cuadros = efecto.getKeyframes();
        const esTransicion = a instanceof CSSTransition;
        const curva = esTransicion ? String(efecto.getTiming().easing) : String(cuadros[0]?.easing ?? "linear");
        salida.push({
          tipo: esTransicion ? "transicion" : "animacion",
          nombre: esTransicion ? (a as CSSTransition).transitionProperty : (a as CSSAnimation).animationName,
          sobre: nombreDe(blanco, efecto.pseudoElement),
          duracionMs: Math.round(Number(t.duration)),
          retrasoMs: Math.round(Number(t.delay)),
          relleno: String(t.fill),
          iteraciones: t.iterations === Infinity ? "infinito" : Number(t.iterations),
          curva,
          curvaToken: curvas[norm(curva)] ?? "(sin token)",
          propiedades: [...new Set(cuadros.flatMap((k) => Object.keys(k)))].filter(
            (k) => !["offset", "easing", "composite", "computedOffset"].includes(k),
          ),
        });
      }
      return salida.sort((x, y) => (x.sobre + x.nombre).localeCompare(y.sobre + y.nombre));
    },
    { accion, raiz },
  ) as Promise<MedidaMovimiento[]>;
}

/** Caja, transformación y radio de un control en reposo y mientras se lo presiona. No lo acciona. */
export async function medirPresionado(page: Page, selector: string) {
  const control = page.locator(selector).first();
  await control.scrollIntoViewIfNeeded();
  const leer = () =>
    control.evaluate(async (el) => {
      await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => null)));
      const e = getComputedStyle(el);
      const c = el.getBoundingClientRect();
      return { transform: e.transform, radio: e.borderTopLeftRadius, ancho: Math.round(c.width * 100) / 100, alto: Math.round(c.height * 100) / 100 };
    });
  const reposo = await leer();
  const caja = (await control.boundingBox())!;
  await page.mouse.move(caja.x + caja.width / 2, caja.y + caja.height / 2);
  await page.mouse.down();
  const transicion = await control.evaluate((el) => {
    const e = getComputedStyle(el);
    return { duracion: e.transitionDuration.split(",")[0]!.trim(), curva: e.transitionTimingFunction.split(/,(?![^(]*\))/)[0]!.trim() };
  });
  const presionado = await leer();
  // Se suelta encima, pero el clic no llega a nadie: medir no tiene que accionar el control.
  await page.evaluate(() =>
    window.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true }),
  );
  await page.mouse.up();
  await page.mouse.move(2, 2);
  return { sobre: selector, reposo, presionado, transicion, cambia: JSON.stringify(reposo) !== JSON.stringify(presionado) };
}
