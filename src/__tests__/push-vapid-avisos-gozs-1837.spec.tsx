// @vitest-environment jsdom
// GOZS-1837 · «Activar avisos»: sin clave VAPID se muestra un mensaje claro en español (no el error crudo
// del navegador), con clave la suscripción se guarda en push_suscripciones y un guardado rechazado no se
// presenta como éxito. Studio también ofrece activar avisos.
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const upsert = vi.fn();
const getSession = vi.fn();
const clienteFalso = {
  from: vi.fn(() => ({ upsert, delete: () => ({ eq: vi.fn().mockResolvedValue({ error: null }) }) })),
  auth: { getSession },
};

vi.mock("@/lib/supabase/perezoso", () => ({
  obtenerSupabase: async () => clienteFalso,
  supabaseSiCargado: () => clienteFalso,
}));
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) } }),
}));
vi.mock("@/lib/sw-registro", () => ({ registerServiceWorker: vi.fn().mockResolvedValue(null) }));

import {
  MENSAJE_ERROR_GUARDADO,
  MENSAJE_ERROR_SUSCRIPCION,
  MENSAJE_SIN_VAPID,
  subscribeToPush,
  urlBase64ToBytes,
} from "@/lib/push-notifications";
import { AvisosPushStudio } from "@/components/coach/avisos-push-studio";
import { AthleteChat } from "@/components/athlete/athlete-chat";
import { useChatStore } from "@/store/use-chat-store";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Clave pública de ejemplo (65 bytes, formato P-256 sin comprimir) en base64url.
const VAPID = "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
const USUARIO = "11111111-1111-1111-1111-111111111111";
const ERROR_CRUDO = "Registration failed - push service error: subscribing for push requires an app server key";

const requestPermission = vi.fn();
const subscribe = vi.fn();
const getSubscription = vi.fn();

function subFalsa(clave: Uint8Array | null, endpoint = "https://push.example/sub-1") {
  return {
    options: { applicationServerKey: clave ? clave.buffer : null },
    unsubscribe: vi.fn().mockResolvedValue(true),
    toJSON: () => ({ endpoint, keys: { p256dh: "p256dh-1", auth: "auth-1" } }),
  };
}

function almacenamientoEnMemoria(): Storage {
  const datos = new Map<string, string>();
  return {
    get length() {
      return datos.size;
    },
    clear: () => datos.clear(),
    getItem: (k) => datos.get(k) ?? null,
    key: (i) => [...datos.keys()][i] ?? null,
    removeItem: (k) => void datos.delete(k),
    setItem: (k, v) => void datos.set(k, String(v)),
  };
}

beforeEach(() => {
  Object.defineProperty(window, "localStorage", { value: almacenamientoEnMemoria(), configurable: true });
  upsert.mockReset().mockResolvedValue({ error: null });
  getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: USUARIO } } } });
  requestPermission.mockReset().mockResolvedValue("granted");
  subscribe.mockReset().mockImplementation(async (opts: { applicationServerKey: Uint8Array }) =>
    subFalsa(opts.applicationServerKey),
  );
  getSubscription.mockReset().mockResolvedValue(null);
  Object.defineProperty(window, "Notification", {
    value: { permission: "default", requestPermission },
    configurable: true,
    writable: true,
  });
  Object.defineProperty(window, "PushManager", { value: class {}, configurable: true, writable: true });
  Object.defineProperty(navigator, "serviceWorker", {
    value: { getRegistration: vi.fn().mockResolvedValue({ pushManager: { getSubscription, subscribe } }) },
    configurable: true,
  });
  Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("GOZS-1837 · subscribeToPush", () => {
  it("GIVEN falta NEXT_PUBLIC_VAPID_PUBLIC_KEY WHEN se activan los avisos THEN mensaje claro y no se pide permiso ni se suscribe", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    const res = await subscribeToPush(USUARIO);
    expect(res).toEqual({ success: false, error: MENSAJE_SIN_VAPID });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
  });

  it("GIVEN clave VAPID y permiso concedido WHEN se activa THEN se suscribe con esa clave y guarda la fila en push_suscripciones", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    const res = await subscribeToPush(USUARIO);
    expect(res.success).toBe(true);
    expect(res.error).toBeUndefined();
    expect(Array.from(subscribe.mock.calls[0]![0].applicationServerKey as Uint8Array)).toEqual(
      Array.from(urlBase64ToBytes(VAPID)),
    );
    expect(clienteFalso.from).toHaveBeenCalledWith("push_suscripciones");
    expect(upsert).toHaveBeenCalledWith(
      { usuario_id: USUARIO, endpoint: "https://push.example/sub-1", p256dh: "p256dh-1", auth: "auth-1" },
      { onConflict: "usuario_id,endpoint" },
    );
  });

  it("GIVEN la base rechaza el guardado (upsert devuelve error) WHEN se activa THEN no se informa éxito ni queda caché local", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    upsert.mockResolvedValue({ error: { code: "42501", message: "new row violates row-level security policy" } });
    const res = await subscribeToPush(USUARIO);
    expect(res).toEqual({ success: false, error: MENSAJE_ERROR_GUARDADO });
    expect(window.localStorage.getItem(`gozs_push_sub_${USUARIO}`)).toBeNull();
  });

  it("GIVEN el navegador rechaza la suscripción WHEN se activa THEN el texto crudo no llega a la pantalla", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    subscribe.mockRejectedValue(new DOMException(ERROR_CRUDO, "AbortError"));
    const res = await subscribeToPush(USUARIO);
    expect(res).toEqual({ success: false, error: MENSAJE_ERROR_SUSCRIPCION });
  });

  it("GIVEN una suscripción previa hecha sin clave WHEN se activa THEN se rehace con la clave vigente", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    const vieja = subFalsa(null, "https://push.example/vieja");
    getSubscription.mockResolvedValue(vieja);
    const res = await subscribeToPush(USUARIO);
    expect(vieja.unsubscribe).toHaveBeenCalled();
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(res.subscription?.endpoint).toBe("https://push.example/sub-1");
  });

  it("GIVEN una suscripción previa con la misma clave WHEN se activa THEN se reutiliza sin re-suscribir", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    const actual = subFalsa(urlBase64ToBytes(VAPID), "https://push.example/actual");
    getSubscription.mockResolvedValue(actual);
    const res = await subscribeToPush(USUARIO);
    expect(actual.unsubscribe).not.toHaveBeenCalled();
    expect(subscribe).not.toHaveBeenCalled();
    expect(res.subscription?.endpoint).toBe("https://push.example/actual");
  });
});

describe("GOZS-1837 · «Activar avisos» en Studio", () => {
  let root: Root | null = null;
  let contenedor: HTMLDivElement | null = null;

  async function montar() {
    contenedor = document.createElement("div");
    document.body.appendChild(contenedor);
    root = createRoot(contenedor);
    await act(async () => root!.render(<AvisosPushStudio />));
  }

  afterEach(() => {
    act(() => root?.unmount());
    contenedor?.remove();
    root = null;
    contenedor = null;
  });

  async function tocarActivar() {
    const boton = contenedor!.querySelector<HTMLButtonElement>('[data-testid="studio-toggle-push-btn"]')!;
    expect(boton.textContent).toContain("Activar avisos");
    await act(async () => boton.click());
  }

  it("GIVEN push apagado por bandera WHEN se abre la bandeja THEN no se ofrece", async () => {
    vi.stubEnv("NEXT_PUBLIC_ENABLE_PUSH", "");
    await montar();
    expect(contenedor!.querySelector('[data-testid="studio-push-container"]')).toBeNull();
  });

  it("GIVEN falta la clave VAPID en el build WHEN el coach toca «Activar avisos» THEN ve el mensaje en español, no el error del navegador", async () => {
    vi.stubEnv("NEXT_PUBLIC_ENABLE_PUSH", "true");
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    subscribe.mockRejectedValue(new DOMException(ERROR_CRUDO, "AbortError"));
    await montar();
    await tocarActivar();
    const texto = contenedor!.textContent ?? "";
    expect(texto).toContain(MENSAJE_SIN_VAPID);
    expect(texto).not.toContain("app server key");
  });

  it("GIVEN clave VAPID y sesión de coach WHEN toca «Activar avisos» THEN guarda la fila con su id y muestra avisos activos", async () => {
    vi.stubEnv("NEXT_PUBLIC_ENABLE_PUSH", "true");
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID);
    await montar();
    await tocarActivar();
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ usuario_id: USUARIO }), expect.anything());
    const boton = contenedor!.querySelector('[data-testid="studio-toggle-push-btn"]')!;
    expect(boton.textContent).toContain("Avisos activos");
    expect(boton.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("GOZS-1837 · «Activar avisos» en el chat de la PWA del alumno", () => {
  let root: Root | null = null;
  let contenedor: HTMLDivElement | null = null;

  afterEach(() => {
    act(() => root?.unmount());
    contenedor?.remove();
    root = null;
    contenedor = null;
    useChatStore.getState().setAthleteChatOpen(false);
  });

  it("GIVEN falta la clave VAPID WHEN el alumno toca «Activar avisos» THEN ve el mensaje en español", async () => {
    vi.stubEnv("NEXT_PUBLIC_ENABLE_PUSH", "true");
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    subscribe.mockRejectedValue(new DOMException(ERROR_CRUDO, "AbortError"));
    useChatStore.getState().setAthleteChatOpen(true);
    Element.prototype.scrollIntoView = vi.fn(); // jsdom no lo implementa
    contenedor = document.createElement("div");
    document.body.appendChild(contenedor);
    root = createRoot(contenedor);
    await act(async () => root!.render(<AthleteChat athleteId={USUARIO} athleteName="Gonzalo" />));
    const boton = contenedor.querySelector<HTMLButtonElement>('[data-testid="toggle-push-btn"]')!;
    expect(boton.textContent).toContain("Activar avisos");
    await act(async () => boton.click());
    const aviso = contenedor.querySelector('[data-testid="push-subscription-container"]')!.textContent ?? "";
    expect(aviso).toContain(MENSAJE_SIN_VAPID);
    expect(aviso).not.toContain("app server key");
  });
});
