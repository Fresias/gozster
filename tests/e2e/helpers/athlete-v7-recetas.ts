import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page } from "@playwright/test";
import type { TemaContraste } from "./contraste";

// Lista de pantallas de referencia de Athlete v7 (antes leída de docs/athlete-v7/referencia/capturar.mjs, retirado en GOZS-972).
export const PANTALLAS: string[] = [
  // Acceso
  "onb1", "onbname", "onb2", "onb3",
  // Entrenar
  "inicio", "inicio-semana", "inicio-dia", "inicio-sinplan", "inicio-cargando", "inicio-error",
  "inicio-offline", "inicio-pendientes", "inicio-instalar", "inicio-instalar-android",
  "inicio-vencida", "inicio-suscripcion", "chat",
  // Sesión
  "rutina", "rutina-curso", "rutina-terminar", "rutina-molestia", "registro", "registro-datos",
  "config", "cuest", "cuest-hecho", "cierre", "cierre-off", "toast-sesion",
  // Ejercicio
  "ex-aprox", "ex-ss", "ex-tec", "ex-tec-rpe", "ex-tiempo", "ex-tiempo-run", "ex-drop", "ex-drop-2",
  "ex-uni", "ex-uni-izq", "ex-rest", "ex-rest-pausa", "ex-descanso-info", "ex-record", "toast-record",
  "ex-x10", "ex-rej", "ex-offline", "toast-sinsenal", "ex-completo",
  "ex-videos", "ex-video-estados", "setvideo", "notes", "video",
  // Molestias
  "mol-modal", "mol-modal-alta", "mol-modal-alarma", "mol-leve", "mol-mod", "mol-alta", "mol-alarma",
  "mol-hereda", "mol-lumbar", "mol-no-hereda", "mol-otro",
  // Historial y progreso
  "hist", "hist-open", "hist-open-tec", "hist-fix", "hist-dash", "hist-vacio", "hist-off",
  "prog", "prog-tec", "prog-vacio", "prog-off",
  // Clases
  "cls", "cls-mes", "cls-reservada", "cls-cupo", "cls-dia-vacio", "cls-off",
];

export const STUB_URL = process.env.E2E_STUB_URL ?? "http://localhost:54321";
export const APP_URL = process.env.E2E_APP_URL ?? "http://localhost:3100";

export const FIXTURE_BASE = JSON.parse(
  readFileSync(join(process.cwd(), "tests", "e2e", "fixtures", "athlete-v7.json"), "utf8"),
);
export const LUCIA_ID: string = FIXTURE_BASE.user.id;
export const DIA_1 = FIXTURE_BASE.dias_rutina[0].id as string;
export const DIA_2 = FIXTURE_BASE.dias_rutina[1].id as string;
export const EJ_SQ = FIXTURE_BASE.ejercicios_en_rutina[0].id as string;
export const EJ_BP = FIXTURE_BASE.ejercicios_en_rutina[1].id as string;
export const EJ_RM = FIXTURE_BASE.ejercicios_en_rutina[2].id as string;
export const EJ_PL = FIXTURE_BASE.ejercicios_en_rutina[3].id as string;
export const EJ_JL = FIXTURE_BASE.ejercicios_en_rutina[4].id as string;
export const EJ_ZB = FIXTURE_BASE.ejercicios_en_rutina[6].id as string;

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

export function buildSessionCookie(user = FIXTURE_BASE.user) {
  return {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({
      sub: user.id,
      exp: 4102444800,
      role: "authenticated",
    })}.sig`,
    refresh_token: "e2e-refresh",
    expires_at: 4102444800,
    expires_in: 3600,
    token_type: "bearer",
    user,
  };
}

export interface PrepararOpciones {
  tema: TemaContraste;
  fixture?: Record<string, unknown>;
  onboardingCompletado?: boolean;
  athleteStore?: Record<string, unknown>;
  offline?: boolean;
  reducedMotion?: "reduce" | "no-preference";
}

export async function prepararEntorno(page: Page, opts: PrepararOpciones) {
  const fixture = opts.fixture ?? structuredClone(FIXTURE_BASE);
  await page.request.put(`${STUB_URL}/__e2e/fixtures`, { data: fixture });

  await page.context().addCookies([
    {
      name: "sb-localhost-auth-token",
      value: `base64-${b64url(buildSessionCookie(FIXTURE_BASE.user))}`,
      url: APP_URL,
    },
  ]);

  await page.emulateMedia({
    colorScheme: opts.tema,
    reducedMotion: opts.reducedMotion ?? "reduce",
  });
  // setSystemTime (no setFixedTime): misma fecha, pero Date.now() avanza. Con el reloj congelado el
  // candado anti doble toque de registrar serie (crearCandadoRegistro, Date.now) no se libera nunca.
  await page.clock.setSystemTime(new Date("2026-11-17T10:00:00-03:00"));

  const athleteStoreSeed = {
    state: {
      onboardingCompletado: opts.onboardingCompletado ?? true,
      mostrarTimerDescanso: true,
      nivelVistaAlumno: "SIMPLE",
      membershipStatus: "ACTIVE",
      currentSession: {
        id: "aaaaaaaa-1111-4111-8111-111111111101",
        nombre_rutina: "Lucía Fernández: DÍA 1",
        fecha: "2026-11-17",
        ejercicios: [],
        studentId: LUCIA_ID,
        studentName: "Lucía Fernández",
      },
      ...(opts.athleteStore ?? {}),
    },
    version: 2,
  };

  await page.addInitScript(
    ({ tema, userId, storeJson }) => {
      try {
        window.localStorage.setItem("gozster-theme", tema);
        window.sessionStorage.setItem("gozster-fondo-semilla", "3");
        window.localStorage.setItem(`gozster-athlete-store:${userId}`, storeJson);
      } catch {
        // ignore
      }
    },
    { tema: opts.tema, userId: LUCIA_ID, storeJson: JSON.stringify(athleteStoreSeed) },
  );

  if (opts.offline) {
    await page.context().setOffline(true);
  }
}

export type RecetaRunner = (page: Page, tema: TemaContraste) => Promise<void>;

// Desde GOZS-1255 el plan del alumno llega embebido en una sola lectura de perfiles.
export const esLecturaPlanAlumno = (url: URL) =>
  url.pathname.endsWith("/rest/v1/perfiles") &&
  (url.searchParams.get("select") ?? "").includes("planes_entrenamiento");

export const SIN_RECETA: Record<string, string> = {
  "ex-descanso-info":
    "GOZS-949: se quitó el chip de descanso y su ayuda de la barra del ejercicio; el lugar lo ocupa el video del ejercicio.",
};

export const RECETAS_ACCESO_ENTRENAR: Record<string, RecetaRunner> = {
  onb1: async (page, tema) => {
    await prepararEntorno(page, { tema, onboardingCompletado: false });
    await page.goto("/athlete");
    await expect(page.getByRole("dialog", { name: "Bienvenida a GOZSter" })).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/Tu plan ya está listo\./)).toBeVisible();
  },
  onbname: async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.onb1!(page, tema);
    const dlg = page.getByRole("dialog", { name: "Bienvenida a GOZSter" });
    await dlg.getByRole("button", { name: "Empezar" }).click();
    await expect(dlg.getByTestId("onboarding-paso-nombre")).toBeVisible();
  },
  onb2: async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.onbname!(page, tema);
    const dlg = page.getByRole("dialog", { name: "Bienvenida a GOZSter" });
    await dlg.getByRole("button", { name: "Continuar" }).click();
    await expect(dlg.getByText("¿Cómo querés ver tus ejercicios?")).toBeVisible();
  },
  onb3: async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.onb2!(page, tema);
    const dlg = page.getByRole("dialog", { name: "Bienvenida a GOZSter" });
    await dlg.getByRole("button", { name: /Continuar con/i }).click();
    await expect(dlg.getByText(/descanso después de cada serie/i)).toBeVisible();
  },
  inicio: async (page, tema) => {
    await prepararEntorno(page, { tema });
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("hero-dia-hoy")).toBeVisible();
  },
  "inicio-semana": async (page, tema) => {
    await prepararEntorno(page, {
      tema,
      athleteStore: {
        sesionesCompletadas: [
          {
            id: "66666666-6666-4666-8666-666666666699",
            dia_id: FIXTURE_BASE.dias_rutina[0].id,
            fecha: "2026-11-16T18:00:00-03:00",
          },
        ],
      },
    });
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId("dia-hecho-check")).toBeVisible();
    await expect(page.getByText(/1\/3 esta semana/i)).toHaveCount(0);
  },
  "inicio-dia": async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.inicio!(page, tema);
    await page.getByTestId("hacer-otro-dia-btn").click();
    await expect(page.getByText("¿Qué día querés hacer hoy?")).toBeVisible();
  },
  "inicio-sinplan": async (page, tema) => {
    const fixtureSinPlan = structuredClone(FIXTURE_BASE);
    fixtureSinPlan.planes_entrenamiento = [];
    fixtureSinPlan.dias_rutina = [];
    fixtureSinPlan.ejercicios_en_rutina = [];
    await prepararEntorno(page, { tema, fixture: fixtureSinPlan });
    await page.goto("/athlete");
    await expect(page.getByTestId("inicio-sin-plan")).toBeVisible({ timeout: 25_000 });
    await expect(page.getByText(/Todavía no tenés un plan/i)).toBeVisible();
  },
  "inicio-error": async (page, tema) => {
    await prepararEntorno(page, { tema });
    // Antes de navegar: el shell puede leer el plan ya desde Historial y luego no relee (cooldown 30 s).
    await page.route(esLecturaPlanAlumno, async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Internal Server Error" }),
      });
    });
    await page.goto("/athlete/historial");
    await expect(page.getByTestId("historial-sesiones-container")).toBeVisible({ timeout: 25_000 });
    await page.getByRole("link", { name: "Entrenar", exact: true }).click({ position: { x: 64, y: 16 } });
    await expect(page.getByTestId("inicio-error")).toBeVisible({ timeout: 15_000 });
  },
  "inicio-instalar": async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.inicio!(page, tema);
    await page.getByTestId("instalar-app-btn").click();
    await expect(page.getByTestId("instalar-app-sheet")).toBeVisible();
    await page.getByTestId("instalar-os-ios").click();
  },
  "inicio-instalar-android": async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.inicio!(page, tema);
    await page.getByTestId("instalar-app-btn").click();
    await expect(page.getByTestId("instalar-app-sheet")).toBeVisible();
    await page.getByTestId("instalar-os-android").click();
  },
  "inicio-cargando": async (page, tema) => {
    await prepararEntorno(page, { tema });
    // Antes de navegar, por el mismo motivo que inicio-error: la lectura del plan queda colgada 8 s.
    await page.route(esLecturaPlanAlumno, async (route) => {
      await new Promise((r) => setTimeout(r, 8_000));
      await route.abort().catch(() => {});
    });
    await page.goto("/athlete/historial");
    await expect(page.getByTestId("historial-sesiones-container")).toBeVisible({ timeout: 25_000 });
    await page.getByRole("link", { name: "Entrenar", exact: true }).click({ position: { x: 64, y: 16 } });
    await expect(page.getByText("Cargando tu plan…")).toBeVisible({ timeout: 10_000 });
  },
  "inicio-offline": async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.inicio!(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    // v7.2 (#913): el chip muestra «Sin señal»; el detalle va en el nombre accesible.
    await expect(page.getByTestId("chip-red-texto")).toHaveText("Sin señal");
    await expect(page.getByTestId("chip-red")).toHaveAccessibleName("Sin señal · se guarda igual");
  },
  "inicio-pendientes": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await registrarSeriesSeguidas(page, EJ_SQ, 3);
    await page.getByTestId("volver-a-mis-dias-btn").click();
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("chip-red-texto")).toHaveText("Sin señal");
    await expect(page.getByTestId("chip-red")).toHaveAccessibleName("Sin señal, 3 series guardadas en el teléfono");
  },
  "inicio-vencida": async (page, tema) => {
    await prepararEntorno(page, {
      tema,
      athleteStore: { membershipStatus: "EXPIRED_PAYMENT_PENDING" },
    });
    await page.goto("/athlete");
    await expect(page.getByTestId("athlete-expired-dialog")).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("expired-dismiss").click();
    await expect(page.getByTestId("athlete-expired-banner")).toBeVisible();
  },
  "inicio-suscripcion": async (page, tema) => {
    await prepararEntorno(page, {
      tema,
      athleteStore: { membershipStatus: "EXPIRED_PAYMENT_PENDING" },
    });
    await page.goto("/athlete");
    await expect(page.getByTestId("athlete-expired-dialog")).toBeVisible({ timeout: 25_000 });
  },
  chat: async (page, tema) => {
    await RECETAS_ACCESO_ENTRENAR.inicio!(page, tema);
    await page.getByTestId("athlete-chat-fab").click();
    await expect(page.getByTestId("athlete-chat-messages-container")).toBeVisible();
  },
};

// Registra n series de un ejercicio suelto. El candado anti doble toque (600 ms) dura más que el feedback
// «✓ Serie guardada» (450 ms), así que dos toques seguidos pueden perderse sin aviso: se reabre el ejercicio
// entre series (cada montaje trae un candado nuevo) y se verifica el progreso en vez de esperar tiempo.
export async function registrarSeriesSeguidas(page: Page, ejId: string, n: number) {
  for (let i = 0; i < n; i++) {
    await page.getByTestId(`exercise-select-btn-${ejId}`).click();
    await page.getByTestId(`single-exercise-container-${ejId}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("registrar-serie-btn")).toHaveText(`Registrar serie ${i + 1}`);
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByRole("progressbar", { name: new RegExp(`^${i + 1} de \\d+ series$`) })).toBeVisible();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();
  }
}

export async function entrarADia1(page: Page, tema: TemaContraste, opts?: Omit<PrepararOpciones, "tema">) {
  await prepararEntorno(page, { tema, ...opts });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("empezar-dia-btn").click();
  await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
}

export async function entrarADia2(page: Page, tema: TemaContraste) {
  await prepararEntorno(page, { tema });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
  await page.getByTestId("hacer-otro-dia-btn").click();
  await page.getByTestId(`sheet-option-dia-${DIA_2}`).click();
  await page.getByTestId("confirmar-cambio-dia-btn").click();
  await page.getByTestId("empezar-dia-btn").click();
  await expect(page.getByTestId("live-workout-container")).toBeVisible({ timeout: 15_000 });
}

export const RECETAS_SESION: Record<string, RecetaRunner> = {
  rutina: async (page, tema) => {
    await entrarADia1(page, tema);
    await expect(page.getByTestId("exercise-selector-column")).toBeVisible();
  },
  "rutina-curso": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    for (let i = 0; i < 4; i++) {
      await page.getByTestId("registrar-serie-btn").click();
      const omitir = page.getByRole("button", { name: "Omitir" });
      if (await omitir.isVisible().catch(() => false)) await omitir.click();
    }
    await page.getByTestId("registrar-serie-btn").click();
    const omitirBp = page.getByRole("button", { name: "Omitir" });
    if (await omitirBp.isVisible().catch(() => false)) await omitirBp.click();
    await page.getByTestId("registrar-serie-btn").click();
    if (await omitirBp.isVisible().catch(() => false)) await omitirBp.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId("exercise-selector-column")).toBeVisible();
  },
  "rutina-terminar": async (page, tema) => {
    await RECETAS_SESION["rutina-curso"]!(page, tema);
    await page.getByTestId("terminar-entrenamiento-btn-entrenar").click();
    await expect(page.getByTestId("confirmar-terminar-card")).toBeVisible();
    await page.getByTestId("confirmar-terminar-card").scrollIntoViewIfNeeded();
  },
  "rutina-molestia": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-mod"]!(page, tema);
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(page.getByTestId(`molestia-chip-${EJ_BP}`)).toBeVisible();
  },
  registro: async (page, tema) => {
    await entrarADia1(page, tema);
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId("tab-registro-dia").click();
    await expect(page.getByTestId("registro-dia-container")).toBeVisible();
  },
  "registro-datos": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    for (let i = 0; i < 4; i++) {
      await page.getByTestId("registrar-serie-btn").click();
      const omitir = page.getByRole("button", { name: "Omitir" });
      if (await omitir.isVisible().catch(() => false)) await omitir.click();
    }
    await page.getByTestId("registrar-serie-btn").click();
    const omitir1 = page.getByRole("button", { name: "Omitir" });
    if (await omitir1.isVisible().catch(() => false)) await omitir1.click();
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir2 = page.getByRole("button", { name: "Omitir" });
    if (await omitir2.isVisible().catch(() => false)) await omitir2.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId("tab-registro-dia").click();
    await expect(page.getByTestId("registro-dia-container")).toBeVisible();
    await expect(page.getByTestId(`log-row-${EJ_SQ}-1`)).toBeVisible();
  },
  config: async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId("athlete-settings-btn").click();
    await expect(page.getByRole("dialog", { name: "Configuración" })).toBeVisible();
  },
  cuest: async (page, tema) => {
    await RECETAS_SESION.config!(page, tema);
    await page.getByTestId("tab-cuestionario").click();
    await expect(page.getByTestId("cuestionario-inicial-container")).toBeVisible();
  },
  "cuest-hecho": async (page, tema) => {
    await entrarADia1(page, tema, {
      athleteStore: {
        cuestionarioInicial: {
          id: "cccccccc-1111-4111-8111-111111111101",
          alumno_id: LUCIA_ID,
          objetivo_principal: "Hipertrofia / ganancia muscular",
          experiencia_previa: "Intermedio (1 a 3 años)",
          dias_disponibles_semana: 4,
          molestias_o_lesiones_previas: "Ninguna",
          equipamiento_disponible: "Gimnasio comercial completo",
          respuestas_extra: {},
          completado_at: "2026-11-02T10:00:00-03:00",
          updated_at: "2026-11-02T10:00:00-03:00",
        },
      },
    });
    await page.getByTestId("athlete-settings-btn").click();
    await page.getByTestId("tab-cuestionario").click();
    await expect(page.getByTestId("cuestionario-completado-badge")).toBeVisible();
  },
  cierre: async (page, tema) => {
    await entrarADia1(page, tema);
    // Press banca integra superserie: abre el Ciclo SS con «Última» y steppers (GOZS-853), no la tarjeta individual.
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    const itemBp = page.getByTestId(`ss-cycle-item-${EJ_BP}`);
    await expect(itemBp).toContainText("Última: 45 kg × 9", { timeout: 10_000 });
    await itemBp.getByTestId(`ss-peso-input-${EJ_BP}-U`).fill("47,5");
    await itemBp.getByTestId(`ss-reps-input-${EJ_BP}-U`).fill("8");
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId("nuevo-record-banner")).toBeVisible();
    await page.getByTestId("volver-a-rutina-btn").click();
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId("tab-registro-dia").click();
    await page.getByTestId("terminar-entrenamiento-btn").click();
    await expect(page.getByTestId("cierre-dia-modal")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("cierre-dia-pr-item-0")).toBeVisible();
  },
  "cierre-off": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    for (let i = 0; i < 3; i++) {
      await page.getByTestId(`single-exercise-container-${EJ_SQ}`).scrollIntoViewIfNeeded();
      await page.getByTestId("registrar-serie-btn").click();
      const omitir = page.getByRole("button", { name: "Omitir" });
      if (await omitir.isVisible().catch(() => false)) await omitir.click();
    }
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId("tab-registro-dia").click();
    await page.getByTestId("terminar-entrenamiento-btn").click();
    await expect(page.getByTestId("cierre-dia-modal")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("cierre-dia-estado-chip")).toContainText("Guardada en el teléfono");
  },
  "toast-sesion": async (page, tema) => {
    await RECETAS_SESION.cierre!(page, tema);
    // «Volver al inicio» se queda en /athlete con el toast (GOZS-1097).
    await page.getByTestId("cierre-dia-volver-athlete-btn").click();
    await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("toast-sesion")).toBeVisible();
  },
};

export const RECETAS_EJERCICIO: Record<string, RecetaRunner> = {
  "ex-aprox": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_SQ}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId(`single-exercise-container-${EJ_SQ}`)).toBeVisible();
  },
  "ex-ss": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_BP}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("superserie-circuit-banner")).toBeVisible();
  },
  "ex-tec": async (page, tema) => {
    await entrarADia1(page, tema, {
      athleteStore: { nivelVistaAlumno: "TECNICA", vistaElegidaPorAlumno: "TECNICA" },
    });
    // La tarjeta de serie técnica (input-rpe) es de ejercicios sueltos; Press banca abre el Ciclo SS (GOZS-853).
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_SQ}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("input-rpe")).toBeVisible();
  },
  "ex-tec-rpe": async (page, tema) => {
    await RECETAS_EJERCICIO["ex-tec"]!(page, tema);
    // GOZS-1579: el RPE se registra en la celda "RPE reg"; la ayuda de RPE vive en su hoja.
    await page.getByTestId(`rpe-reg-${EJ_SQ}`).click();
    await page.getByRole("button", { name: "Qué es RPE" }).click();
    // La ayuda describe el RPE elegido en la hoja («RPE 8 de 10: …», textoRpe).
    await page.getByRole("group", { name: "Atajos de RPE" }).getByRole("button", { name: "8", exact: true }).click();
    await expect(page.getByText(/RPE 8 de 10:/)).toBeVisible();
  },
  "ex-tiempo": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_PL}`).click();
    await page.getByTestId("timer-ejercicio-tiempo").scrollIntoViewIfNeeded();
    await expect(page.getByTestId("timer-ejercicio-tiempo")).toBeVisible();
  },
  "ex-tiempo-run": async (page, tema) => {
    await RECETAS_EJERCICIO["ex-tiempo"]!(page, tema);
    await page.getByTestId("timer-tiempo-iniciar-btn").click();
    await expect(page.getByTestId("timer-tiempo-pausar-btn")).toBeVisible();
  },
  "ex-drop": async (page, tema) => {
    await entrarADia2(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_JL}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_JL}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("dropset-banner")).toBeVisible();
  },
  "ex-drop-2": async (page, tema) => {
    await RECETAS_EJERCICIO["ex-drop"]!(page, tema);
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await expect(page.getByTestId("registrar-serie-btn")).toContainText("Registrar drop 2");
  },
  "ex-uni": async (page, tema) => {
    await entrarADia2(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_ZB}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_ZB}`).scrollIntoViewIfNeeded();
    await expect(page.getByTestId("unilateral-indicator")).toBeVisible();
  },
  "ex-uni-izq": async (page, tema) => {
    // Desde GOZS-1096 D/I se registran juntas: por defecto «= D/I»; separar muestra la tarjeta izquierda.
    await RECETAS_EJERCICIO["ex-uni"]!(page, tema);
    await expect(page.getByTestId("uni-mode-same")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("uni-mode-split").click();
    await expect(page.getByTestId("uni-mode-split")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("uni-side-I")).toBeVisible();
    await expect(page.getByTestId("registrar-serie-btn")).toContainText("Registrar serie 1");
  },
  "ex-rest": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_SQ}`).scrollIntoViewIfNeeded();
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId("rest-timer-banner")).toBeVisible();
  },
  "ex-rest-pausa": async (page, tema) => {
    await RECETAS_EJERCICIO["ex-rest"]!(page, tema);
    await page.getByRole("button", { name: "Pausar descanso" }).click();
    await expect(page.getByRole("button", { name: "Reanudar descanso" })).toBeVisible();
  },
  "ex-record": async (page, tema) => {
    await entrarADia1(page, tema);
    // Press banca abre el Ciclo SS (GOZS-853): «Última» y campos por ejercicio.
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    const itemBp = page.getByTestId(`ss-cycle-item-${EJ_BP}`);
    await expect(itemBp).toContainText("Última: 45 kg × 9", { timeout: 10_000 });
    await itemBp.getByTestId(`ss-peso-input-${EJ_BP}-U`).fill("47,5");
    await itemBp.getByTestId(`ss-reps-input-${EJ_BP}-U`).fill("8");
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId("nuevo-record-banner")).toBeVisible();
  },
  "toast-record": async (page, tema) => {
    await RECETAS_EJERCICIO["ex-record"]!(page, tema);
    await expect(page.getByTestId("toast-sesion")).toBeVisible();
    await expect(page.getByTestId("toast-sesion")).toContainText("Nuevo récord en Press banca plano");
  },
  "ex-x10": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    const itemBp = page.getByTestId(`ss-cycle-item-${EJ_BP}`);
    await expect(itemBp).toContainText("Última: 45 kg × 9", { timeout: 10_000 });
    await itemBp.getByTestId(`ss-peso-input-${EJ_BP}-U`).fill("450");
    await page.getByTestId("registrar-serie-btn").click();
    await expect(page.getByTestId("atypical-confirmation-dialog")).toBeVisible();
  },
  "ex-rej": async (page, tema) => {
    // GOZS-1651: la cola escribe por `registrar_entrenamiento_lote` (y por registro_series en el respaldo).
    for (const ruta of ["**/rest/v1/registro_series*", "**/rest/v1/rpc/registrar_entrenamiento_lote"]) {
      await page.route(ruta, async (route) => {
        await route.fulfill({
          status: 400,
          contentType: "application/json",
          body: JSON.stringify({ code: "23514", message: "check constraint rejected" }),
        });
      });
    }
    await entrarADia1(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    // setOffline(false) ya dispara «online»: un segundo evento manual lanzaba otro flush con la cola
    // vacía que limpiaba syncError antes de poder verlo.
    await page.context().setOffline(false);
    await expect(page.getByTestId("sync-error-notice")).toBeVisible({ timeout: 10_000 });
  },
  "ex-offline": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    if (await page.getByTestId("volver-a-rutina-btn").isVisible().catch(() => false)) {
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`single-exercise-container-${EJ_BP}`).scrollIntoViewIfNeeded();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await expect(page.getByTestId(`single-exercise-container-${EJ_BP}`)).toBeVisible();
    // GOZS-957: sin "En el teléfono" por fila; la serie offline queda registrada con su lápiz de corrección.
    await expect(page.getByTestId("registradas")).toBeVisible();
    await expect(page.getByTestId("serie-en-telefono")).toHaveCount(0);
    await expect(page.getByTestId(`btn-editar-serie-registrada-${EJ_BP}-1`)).toBeVisible();
  },
  "toast-sinsenal": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    // v7.2: la pérdida de señal se avisa en el encabezado (avión + «Sin señal»), sin aviso flotante.
    await expect(page.getByTestId("chip-red-texto")).toHaveText("Sin señal");
  },
  "ex-completo": async (page, tema) => {
    await entrarADia1(page, tema);
    for (let i = 0; i < 3; i++) {
      await page.getByTestId(`exercise-select-btn-${EJ_RM}`).click();
      await page.getByTestId(`single-exercise-container-${EJ_RM}`).scrollIntoViewIfNeeded();
      await page.getByTestId("registrar-serie-btn").click();
      const omitir = page.getByRole("button", { name: "Omitir" });
      if (await omitir.isVisible().catch(() => false)) await omitir.click();
      await page.getByTestId("volver-a-rutina-btn").click();
    }
    await page.getByTestId(`exercise-select-btn-${EJ_RM}`).click();
    // Remo integra superserie con Press banca: el estado final es el del Ciclo SS (GOZS-853).
    await expect(page.getByText("Superserie completa")).toBeVisible();
  },
  notes: async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId(`exercise-notes-btn-${EJ_SQ}`).click();
    await expect(page.getByTestId("exercise-notes-modal")).toBeVisible();
  },
  video: async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`demo-technique-btn-${EJ_BP}`).click();
    await expect(page.getByTestId("exercise-video-modal")).toBeVisible();
  },
  "ex-videos": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir1 = page.getByRole("button", { name: "Omitir" });
    if (await omitir1.isVisible().catch(() => false)) await omitir1.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId("registrar-serie-btn").click();
    const omitir2 = page.getByRole("button", { name: "Omitir" });
    if (await omitir2.isVisible().catch(() => false)) await omitir2.click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId("serie-video-btn-1").click();
    await expect(page.getByTestId("video-upload-modal")).toBeVisible();
    await page.getByTestId("video-link-toggle-btn").click();
    await page.getByTestId("video-link-input").fill("https://youtu.be/ejemplo");
    await page.getByTestId("submit-video-url-btn").click();
    await expect(page.getByTestId("serie-video-listo-1")).toBeVisible();
    await page.getByTestId("registradas").scrollIntoViewIfNeeded();
  },
  setvideo: async (page, tema) => {
    await RECETAS_EJERCICIO["ex-videos"]!(page, tema);
    await page.getByTestId("serie-video-btn-2").click();
    await expect(page.getByTestId("video-upload-modal")).toBeVisible();
  },
  "ex-video-estados": async (page, tema) => {
    await entrarADia1(page, tema);
    await registrarSeriesSeguidas(page, EJ_SQ, 3);
    // La 4.ª cierra el ejercicio (puede pasar al siguiente): se registra aparte y se vuelve a abrir.
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await expect(page.getByTestId("registrar-serie-btn")).toHaveText("Registrar serie 4");
    await page.getByTestId("registrar-serie-btn").click();
    const omitir = page.getByRole("button", { name: "Omitir" });
    if (await omitir.isVisible().catch(() => false)) await omitir.click();
    const backBtn = page.getByTestId("volver-a-rutina-btn");
    if (await backBtn.isVisible().catch(() => false)) {
      await backBtn.click();
      await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    }
    const videoFile = {
      name: "serie.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("00000018667479706d703432", "hex"),
    };

    await page.getByTestId("serie-video-btn-1").click();
    await page.getByTestId("video-link-toggle-btn").click();
    await page.getByTestId("video-link-input").fill("https://youtu.be/ejemplo");
    await page.getByTestId("submit-video-url-btn").click();
    await expect(page.getByTestId("serie-video-listo-1")).toBeVisible();

    await page.route("**/storage/v1/object/videos-series/**", async (route) => {
      await route.fulfill({
        status: 413,
        contentType: "application/json",
        body: JSON.stringify({ statusCode: "413", error: "Payload too large" }),
      });
    });
    await page.getByTestId("serie-video-btn-4").click();
    await page.getByTestId("video-gallery-input").setInputFiles(videoFile);
    await page.getByTestId("submit-video-url-btn").click();
    await expect(page.getByTestId("serie-video-reintentar-4")).toBeVisible({ timeout: 10_000 });
    await page.unroute("**/storage/v1/object/videos-series/**");

    await page.route("**/storage/v1/object/videos-series/**", async () => {
      // Mantener la subida en curso
    });
    await page.getByTestId("serie-video-btn-2").click();
    await page.getByTestId("video-gallery-input").setInputFiles(videoFile);
    await page.getByTestId("submit-video-url-btn").click();
    await expect(page.getByTestId("serie-video-subiendo-2")).toBeVisible({ timeout: 10_000 });

    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await page.getByTestId("serie-video-btn-3").click();
    await page.getByTestId("video-gallery-input").setInputFiles(videoFile);
    await page.getByTestId("submit-video-url-btn").click();
    await expect(page.getByTestId("serie-video-telefono-3")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("registradas").scrollIntoViewIfNeeded();
  },
};

export const RECETAS_MOLESTIAS: Record<string, RecetaRunner> = {
  "mol-modal": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`exercise-pain-report-btn-${EJ_BP}`).click();
    await expect(page.getByTestId("pain-report-modal")).toBeVisible();
    await page.getByTestId("zona-btn-hombro").click();
    await page.getByTestId("intensity-chip-5").click();
    await expect(page.getByTestId("pain-modal-cartel-4-6")).toBeVisible();
  },
  "mol-modal-alta": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-modal"]!(page, tema);
    await page.getByTestId("intensity-chip-8").click();
    await expect(page.getByTestId("pain-modal-cartel-7-9")).toBeVisible();
  },
  "mol-modal-alarma": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-modal"]!(page, tema);
    await page.getByTestId("red-flag-label-Dolor punzante/súbito").click();
    await expect(page.getByTestId("protocolo-freno-alert")).toBeVisible();
  },
  "mol-leve": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`exercise-pain-report-btn-${EJ_BP}`).click();
    await page.getByTestId("zona-btn-hombro").click();
    await page.getByTestId("intensity-chip-2").click();
    await page.getByTestId("submit-pain-report-btn").click();
    await expect(page.getByTestId("pain-banner-range-1-3")).toBeVisible();
  },
  "mol-mod": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-modal"]!(page, tema);
    await page.getByTestId("submit-pain-report-btn").click();
    await expect(page.getByTestId("pain-banner-range-4-6")).toBeVisible();
  },
  "mol-alta": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-modal-alta"]!(page, tema);
    await page.getByTestId("submit-pain-report-btn").click();
    await expect(page.getByTestId("pain-banner-range-7-9")).toBeVisible();
  },
  "mol-alarma": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-modal-alarma"]!(page, tema);
    await page.getByTestId("submit-pain-report-btn").click();
    await expect(page.getByTestId("live-workout-stop-protocol-banner")).toBeVisible();
  },
  "mol-hereda": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-mod"]!(page, tema);
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_RM}`).click();
    await expect(page.getByTestId("molestia-heredada")).toBeVisible();
  },
  "mol-lumbar": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await page.getByTestId(`exercise-pain-report-btn-${EJ_SQ}`).click();
    await page.getByTestId("zona-btn-lumbar").click();
    await page.getByTestId("intensity-chip-3").click();
    await page.getByTestId("submit-pain-report-btn").click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_PL}`).click();
    await expect(page.getByTestId("molestia-heredada")).toBeVisible();
  },
  "mol-no-hereda": async (page, tema) => {
    await RECETAS_MOLESTIAS["mol-mod"]!(page, tema);
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_SQ}`).click();
    await expect(page.getByTestId("molestia-heredada")).toBeHidden();
    await expect(page.getByTestId("pain-banner-range-4-6")).toBeHidden();
  },
  "mol-otro": async (page, tema) => {
    await entrarADia1(page, tema);
    await page.getByTestId(`exercise-select-btn-${EJ_BP}`).click();
    await page.getByTestId(`exercise-pain-report-btn-${EJ_BP}`).click();
    await page.getByTestId("zona-btn-otro").click();
    await page.getByTestId("intensity-chip-5").click();
    await page.getByTestId("submit-pain-report-btn").click();
    await page.getByTestId("volver-a-rutina-btn").click();
    await page.getByTestId(`exercise-select-btn-${EJ_RM}`).click();
    await expect(page.getByTestId("molestia-heredada")).toBeHidden();
    await expect(page.getByTestId("pain-banner-range-4-6")).toBeHidden();
  },
};

export const SESION_HIST_RECIENTE = FIXTURE_BASE.registro_sesiones[0].id as string;
export const SERIE_HIST_EDITABLE = FIXTURE_BASE.registro_series[1].id as string;

export async function irAHistorial(page: Page, tema: TemaContraste, opts?: Omit<PrepararOpciones, "tema">) {
  await prepararEntorno(page, { tema, ...opts });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
  await page.getByRole("link", { name: "Historial" }).first().click();
  await expect(page.getByTestId("historial-sesiones-container")).toBeVisible({ timeout: 25_000 });
}

export const RECETAS_HISTORIAL_PROGRESO: Record<string, RecetaRunner> = {
  // Historial compacto (GOZS-848): todas las sesiones arrancan colapsadas.
  hist: async (page, tema) => {
    await irAHistorial(page, tema);
    await expect(page.getByTestId(`sesion-card-${SESION_HIST_RECIENTE}`)).toBeVisible({ timeout: 25_000 });
    await expect(page.getByTestId(`detalle-sesion-${SESION_HIST_RECIENTE}`)).toBeHidden();
  },
  "hist-open": async (page, tema) => {
    await RECETAS_HISTORIAL_PROGRESO.hist!(page, tema);
    await page.getByTestId(`btn-expand-sesion-${SESION_HIST_RECIENTE}`).click();
    await expect(page.getByTestId(`detalle-sesion-${SESION_HIST_RECIENTE}`)).toBeVisible();
  },
  "hist-open-tec": async (page, tema) => {
    await irAHistorial(page, tema, {
      athleteStore: { nivelVistaAlumno: "TECNICA", vistaElegidaPorAlumno: "TECNICA" },
    });
    await expect(page.getByTestId(`sesion-card-${SESION_HIST_RECIENTE}`)).toBeVisible({ timeout: 25_000 });
    await page.getByTestId(`btn-expand-sesion-${SESION_HIST_RECIENTE}`).click();
    await expect(page.getByTestId(`detalle-sesion-${SESION_HIST_RECIENTE}`)).toBeVisible();
  },
  "hist-fix": async (page, tema) => {
    await RECETAS_HISTORIAL_PROGRESO["hist-open"]!(page, tema);
    await page.getByTestId(`btn-editar-serie-${SERIE_HIST_EDITABLE}`).click();
    await expect(page.getByTestId(`form-editar-serie-${SERIE_HIST_EDITABLE}`)).toBeVisible();
  },
  "hist-dash": async (page, tema) => {
    await irAHistorial(page, tema);
    await expect(page.getByTestId(`sesion-card-${SESION_HIST_RECIENTE}`)).toBeVisible({ timeout: 25_000 });
    await page.getByTestId("tab-dashboard").click();
    await expect(page.getByTestId("mini-dashboard-container")).toBeVisible();
  },
  "hist-vacio": async (page, tema) => {
    const fixtureVacio = structuredClone(FIXTURE_BASE);
    fixtureVacio.registro_sesiones = [];
    fixtureVacio.registro_series = [];
    await prepararEntorno(page, { tema, fixture: fixtureVacio });
    await page.goto("/athlete/historial");
    await expect(page.getByText("Todavía no hay sesiones")).toBeVisible({ timeout: 25_000 });
  },
  "hist-off": async (page, tema) => {
    await RECETAS_HISTORIAL_PROGRESO["hist-open"]!(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByTestId("historial-sin-conexion")).toBeVisible();
  },
  prog: async (page, tema) => {
    await prepararEntorno(page, { tema });
    await page.goto("/athlete/progreso");
    await expect(page.getByTestId("progreso-ejercicio").first()).toBeVisible({ timeout: 25_000 });
  },
  "prog-tec": async (page, tema) => {
    await prepararEntorno(page, {
      tema,
      athleteStore: { nivelVistaAlumno: "TECNICA", vistaElegidaPorAlumno: "TECNICA" },
    });
    await page.goto("/athlete/progreso");
    await expect(page.getByText(/1RM estimado/i).first()).toBeVisible({ timeout: 25_000 });
  },
  "prog-vacio": async (page, tema) => {
    const fixtureVacio = structuredClone(FIXTURE_BASE);
    fixtureVacio.registro_sesiones = [];
    fixtureVacio.registro_series = [];
    await prepararEntorno(page, { tema, fixture: fixtureVacio });
    await page.goto("/athlete/progreso");
    await expect(page.getByText("Todavía no hay entrenamientos")).toBeVisible({ timeout: 25_000 });
  },
  "prog-off": async (page, tema) => {
    await RECETAS_HISTORIAL_PROGRESO.prog!(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    await expect(page.getByText(/Sin conexión · datos del/i)).toBeVisible();
  },
};

// Sin datos demo (ADR) y con Clases filtradas por actividad habilitada (GOZS-638), la receta necesita
// clases reales de la semana del 17/11 y Funcional habilitado (2 por semana). El domingo queda sin clases.
function fixtureConClases() {
  const fixture = structuredClone(FIXTURE_BASE);
  const clase = (n: number, inicio: string) => ({
    id: `c1a5e500-0000-4000-8000-00000000000${n}`,
    actividad: "FUNCIONAL",
    inicio,
    duracion_minutos: 60,
    capacidad: 12,
    estado: "PROGRAMADA",
    motivo_cancelacion: null,
    nota: null,
    horario_id: null,
  });
  fixture.clases = [
    clase(1, "2026-11-17T18:00:00-03:00"),
    clase(2, "2026-11-17T19:00:00-03:00"),
    clase(3, "2026-11-18T18:00:00-03:00"),
    clase(4, "2026-11-20T18:00:00-03:00"),
  ];
  fixture.reservas = [];
  fixture.alumno_actividades = [
    {
      id: "c1a5e500-1111-4000-8000-000000000001",
      alumno_id: LUCIA_ID,
      actividad: "FUNCIONAL",
      veces_por_semana: 2,
      pase_libre: false,
    },
  ];
  return fixture;
}

export async function irAClases(page: Page, tema: TemaContraste) {
  await prepararEntorno(page, { tema, fixture: fixtureConClases() });
  await page.goto("/athlete");
  await expect(page.getByTestId("inicio-mis-dias-container")).toBeVisible({ timeout: 25_000 });
  await page.getByRole("link", { name: "Clases" }).first().click();
  await expect(page.getByTestId("athlete-classes")).toBeVisible({ timeout: 25_000 });
}

export const RECETAS_CLASES: Record<string, RecetaRunner> = {
  cls: async (page, tema) => {
    await irAClases(page, tema);
    await expect(page.getByTestId("class-booking-card").first()).toBeVisible();
  },
  "cls-reservada": async (page, tema) => {
    await RECETAS_CLASES.cls!(page, tema);
    await page.getByTestId("book-class-btn").first().click();
    await expect(page.getByTestId("cancel-booking-btn").first()).toBeVisible();
  },
  "cls-cupo": async (page, tema) => {
    await RECETAS_CLASES.cls!(page, tema);
    // Cada reserva se confirma antes de la siguiente: si no, el 2.º clic cae en el botón de la 1.ª
    // («Reservando…» → «Cancelar») y abre el diálogo de cancelación que tapa la tira de días.
    await page.getByTestId("book-class-btn").first().click();
    await expect(page.getByTestId("cancel-booking-btn")).toHaveCount(1);
    await page.getByTestId("book-class-btn").first().click();
    await expect(page.getByTestId("cancel-booking-btn")).toHaveCount(2);
    await page.getByTestId("days-strip").getByRole("button", { name: /Mié/i }).click();
    await expect(page.getByTestId("attempt-limit-class-btn").first()).toBeDisabled();
  },
  "cls-mes": async (page, tema) => {
    await RECETAS_CLASES.cls!(page, tema);
    await page.getByRole("button", { name: "Mes", exact: true }).click();
    await expect(page.getByTestId("month-grid")).toBeVisible();
  },
  "cls-dia-vacio": async (page, tema) => {
    await RECETAS_CLASES.cls!(page, tema);
    await page.getByTestId("days-strip").getByRole("button", { name: /Dom/i }).click();
    await expect(page.getByText("No hay clases este día")).toBeVisible();
  },
  "cls-off": async (page, tema) => {
    await RECETAS_CLASES.cls!(page, tema);
    await page.context().setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    // Copy vigente desde GOZS-638: aviso de estado y reservas deshabilitadas sin señal.
    await expect(page.getByRole("status").filter({ hasText: "Sin conexión · Estás sin señal." })).toBeVisible();
    await expect(page.getByRole("button", { name: "Necesitás conexión para reservar" }).first()).toBeDisabled();
  },
};

export const ALL_RECETAS: Record<string, RecetaRunner> = {
  ...RECETAS_ACCESO_ENTRENAR,
  ...RECETAS_SESION,
  ...RECETAS_EJERCICIO,
  ...RECETAS_MOLESTIAS,
  ...RECETAS_HISTORIAL_PROGRESO,
  ...RECETAS_CLASES,
};

export const GRUPOS_RECETAS: Array<[string, Record<string, RecetaRunner>]> = [
  [
    "Acceso",
    {
      onb1: RECETAS_ACCESO_ENTRENAR.onb1!,
      onbname: RECETAS_ACCESO_ENTRENAR.onbname!,
      onb2: RECETAS_ACCESO_ENTRENAR.onb2!,
      onb3: RECETAS_ACCESO_ENTRENAR.onb3!,
    },
  ],
  [
    "Entrenar",
    Object.fromEntries(
      Object.entries(RECETAS_ACCESO_ENTRENAR).filter(
        ([k]) => !["onb1", "onbname", "onb2", "onb3"].includes(k),
      ),
    ),
  ],
  ["Sesión", RECETAS_SESION],
  ["Ejercicio", RECETAS_EJERCICIO],
  ["Molestias", RECETAS_MOLESTIAS],
  ["Historial y progreso", RECETAS_HISTORIAL_PROGRESO],
  ["Clases", RECETAS_CLASES],
];
