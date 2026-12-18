import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * GOZS-1593: botón de Configuración en el encabezado de /athlete (salvo entrenando), confirmación
 * de cierre de sesión con aviso de datos sin sincronizar y aviso push manual de versión nueva.
 */
const { pathname, mockCerrarSesion } = vi.hoisted(() => ({
  pathname: { actual: "/athlete" },
  mockCerrarSesion: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => pathname.actual,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
vi.mock("@/lib/session-scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/session-scope")>()),
  cerrarSesion: (...a: unknown[]) => mockCerrarSesion(...a),
}));

// Specs SSR (React 19): los hooks de Zustand leen getState() (AGENTS.md).
vi.mock("@/store/use-athlete-store", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-athlete-store")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) => (sel ? sel(mod.useAthleteStore.getState()) : mod.useAthleteStore.getState()),
    mod.useAthleteStore,
  );
  return { ...mod, useAthleteStore: hook };
});
vi.mock("@/store/use-offline-queue", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/store/use-offline-queue")>();
  const hook = Object.assign(
    (sel?: (s: any) => unknown) =>
      sel ? sel(mod.useOfflineQueueStore.getState()) : mod.useOfflineQueueStore.getState(),
    mod.useOfflineQueueStore,
  );
  return { ...mod, useOfflineQueueStore: hook };
});

import { AthleteShell } from "@/components/athlete/athlete-shell";
import {
  ConfirmarCerrarSesionSheet,
  contarPendientesSinSincronizar,
} from "@/components/athlete/confirmar-cerrar-sesion";
import { useAthleteStore } from "@/store/use-athlete-store";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import {
  PAYLOAD_VERSION_NUEVA,
  avisarVersionNueva,
  esAvisoVersionNueva,
  type SuscripcionPush,
} from "../../supabase/functions/enviar-push/handler";

const shell = () =>
  renderToStaticMarkup(
    <AthleteShell>
      <div>contenido</div>
    </AthleteShell>,
  );

let estadoInicialAthlete: ReturnType<typeof useAthleteStore.getState>;
let estadoInicialCola: ReturnType<typeof useOfflineQueueStore.getState>;

beforeEach(() => {
  estadoInicialAthlete = useAthleteStore.getState();
  estadoInicialCola = useOfflineQueueStore.getState();
  pathname.actual = "/athlete";
  mockCerrarSesion.mockReset();
  useAthleteStore.setState({ onboardingCompletado: true, diaActivoId: null, ejercicioAbiertoId: null });
});

afterEach(() => {
  useAthleteStore.setState(estadoInicialAthlete, true);
  useOfflineQueueStore.setState(estadoInicialCola, true);
});

describe("GOZS-1593: Configuración en el encabezado de /athlete", () => {
  it.each(["/athlete", "/athlete/historial", "/athlete/progreso", "/athlete/clases"])(
    "en %s el botón de Configuración está visible",
    (ruta) => {
      pathname.actual = ruta;
      expect(shell()).toContain('data-testid="athlete-config-btn"');
    },
  );

  it("TRAMPA: durante un entrenamiento activo el botón no aparece", () => {
    useAthleteStore.setState({ diaActivoId: "dia-1" });
    expect(shell()).not.toContain('data-testid="athlete-config-btn"');

    useAthleteStore.setState({ diaActivoId: null, ejercicioAbiertoId: "ej-1" });
    expect(shell()).not.toContain('data-testid="athlete-config-btn"');
  });

  it("el botón de cerrar sesión del encabezado no cierra la sesión al renderizar (abre confirmación)", () => {
    const html = shell();
    expect(html).toContain('data-testid="athlete-cerrar-sesion-btn"');
    expect(mockCerrarSesion).not.toHaveBeenCalled();
  });
});

describe("GOZS-1593: confirmación de cierre de sesión", () => {
  const hoja = () => renderToStaticMarkup(<ConfirmarCerrarSesionSheet isOpen onClose={() => {}} />);

  it("sin pendientes: pregunta, ofrece Cancelar y no muestra aviso", () => {
    const html = hoja();
    expect(html).toContain("¿Cerrar sesión?");
    expect(html).toContain('data-testid="cancelar-cerrar-sesion-btn"');
    expect(html).toContain(">Cerrar sesión</button>");
    expect(html).not.toContain('data-testid="confirmar-cerrar-sesion-pendientes"');
    expect(mockCerrarSesion).not.toHaveBeenCalled();
  });

  it("con series en la cola offline avisa cuántos cambios se perderían antes de confirmar", () => {
    useOfflineQueueStore.setState({
      pendingEvents: [
        { id: "e1", action: "WORKOUT_SET_COMPLETED" },
        { id: "e2", action: "WORKOUT_SET_COMPLETED" },
      ] as never,
    });
    const html = hoja();
    expect(html).toContain('data-testid="confirmar-cerrar-sesion-pendientes"');
    expect(html).toContain("Tenés 2 cambios sin sincronizar.");
    expect(html).toContain(">Cerrar sesión igual</button>");
  });

  it("cerrada no pinta nada", () => {
    expect(renderToStaticMarkup(<ConfirmarCerrarSesionSheet isOpen={false} onClose={() => {}} />)).toBe("");
  });

  it("contarPendientesSinSincronizar suma cola, molestias y perfil pendiente", () => {
    const base = {
      colaOffline: 0,
      molestiasFueraDeSesion: 0,
      nombrePreferidoPendiente: undefined,
      onboardingCompletadoPendiente: false,
      consentimientoDatosPendiente: null,
    };
    expect(contarPendientesSinSincronizar(base)).toBe(0);
    // `null` es un pendiente válido: volver al nombre completo.
    expect(contarPendientesSinSincronizar({ ...base, nombrePreferidoPendiente: null })).toBe(1);
    expect(
      contarPendientesSinSincronizar({
        colaOffline: 3,
        molestiasFueraDeSesion: 1,
        nombrePreferidoPendiente: "Lu",
        onboardingCompletadoPendiente: true,
        consentimientoDatosPendiente: { aceptado_at: "x" },
      }),
    ).toBe(7);
  });
});

describe("GOZS-1593: aviso push manual de versión nueva (enviar-push)", () => {
  const sub = (id: string): SuscripcionPush => ({
    id,
    usuario_id: `u-${id}`,
    endpoint: `https://push.test/${id}`,
    p256dh: "k",
    auth: "a",
  });

  it("solo el cuerpo {aviso: 'version-nueva'} dispara el aviso (el cron sin cuerpo sigue vaciando la cola)", () => {
    expect(esAvisoVersionNueva('{"aviso":"version-nueva"}')).toBe(true);
    expect(esAvisoVersionNueva("")).toBe(false);
    expect(esAvisoVersionNueva(null)).toBe(false);
    expect(esAvisoVersionNueva("no-json")).toBe(false);
    expect(esAvisoVersionNueva('{"aviso":"otro"}')).toBe(false);
  });

  it("manda 'Nueva versión disponible' una vez a cada suscripción de alumno y limpia las vencidas", async () => {
    const enviar = vi.fn(async (s: SuscripcionPush) => (s.id === "vieja" ? 410 : 201));
    const eliminarSuscripcion = vi.fn(async () => undefined);
    const res = await avisarVersionNueva({
      suscripcionesDeAlumnos: async () => [sub("a"), sub("b"), sub("vieja")],
      enviar,
      eliminarSuscripcion,
    });

    expect(enviar).toHaveBeenCalledTimes(3);
    for (const [, payload] of enviar.mock.calls as unknown as [SuscripcionPush, unknown][]) {
      expect(payload).toEqual(PAYLOAD_VERSION_NUEVA);
    }
    expect(PAYLOAD_VERSION_NUEVA.body).toBe("Nueva versión disponible");
    expect(eliminarSuscripcion).toHaveBeenCalledWith("vieja");
    expect(res).toMatchObject({ procesados: 3, enviados: 2, expiradas: 1, fallidos: 0 });
  });
});
