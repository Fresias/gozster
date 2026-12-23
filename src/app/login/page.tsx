"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { ForcePasswordChange, rolTrasCambio } from "@/components/auth/force-password-change";
import {
  resolvePostPasswordChangeRedirect,
  sanitizeRedirectTo,
} from "@/lib/auth-redirect";
import { cerrarSesionAlumno } from "@/lib/session-scope";
import { MENSAJE_SESION_VENCIDA } from "@/lib/sesion-vencida";
import {
  MENSAJE_CAPTCHA_NO_CARGO,
  MENSAJE_CAPTCHA_RECHAZADO,
  captchaBloqueaEnvio,
  cargarHCaptcha,
  esErrorCaptcha,
  argsSignIn,
  opcionesReset,
} from "@/lib/hcaptcha";

const HCAPTCHA_SITEKEY = process.env.NEXT_PUBLIC_HCAPTCHA_SITEKEY;

/**
 * CAPTCHA (hCaptcha) opt-in: solo se activa si NEXT_PUBLIC_HCAPTCHA_SITEKEY está seteada.
 * Con la variable ausente el login funciona igual que hoy (CAPTCHA apagado en Supabase).
 * Monta el widget por callback ref (sirve para el form de login y el de recuperación, que
 * se renderizan de forma excluyente) y expone el token para pasarlo a Supabase Auth.
 * Si el script no carga, expone `errorCarga` y `reintentar` para no dejar el login mudo.
 */
function useHCaptcha() {
  const activo = Boolean(HCAPTCHA_SITEKEY);
  const widgetIdRef = React.useRef<string | null>(null);
  const nodoRef = React.useRef<HTMLDivElement | null>(null);
  const [token, setToken] = React.useState<string | null>(null);
  const [errorCarga, setErrorCarga] = React.useState(false);

  const montar = React.useCallback((node: HTMLDivElement) => {
    setErrorCarga(false);
    cargarHCaptcha().then(
      () => {
        if (!node.isConnected || widgetIdRef.current || !window.hcaptcha) return;
        widgetIdRef.current = window.hcaptcha.render(node, {
          sitekey: HCAPTCHA_SITEKEY as string,
          callback: (t: string) => setToken(t),
          "expired-callback": () => setToken(null),
          "error-callback": () => setToken(null),
        });
      },
      () => {
        if (node.isConnected) setErrorCarga(true);
      },
    );
  }, []);

  const setContainer = React.useCallback(
    (node: HTMLDivElement | null) => {
      if (!activo) return;
      nodoRef.current = node;
      if (!node) {
        if (widgetIdRef.current && window.hcaptcha) {
          try {
            window.hcaptcha.remove(widgetIdRef.current);
          } catch {}
        }
        widgetIdRef.current = null;
        setToken(null);
        return;
      }
      montar(node);
    },
    [activo, montar],
  );

  const reintentar = React.useCallback(() => {
    if (nodoRef.current) montar(nodoRef.current);
  }, [montar]);

  const reset = React.useCallback(() => {
    setToken(null);
    if (widgetIdRef.current && window.hcaptcha) {
      try {
        window.hcaptcha.reset(widgetIdRef.current);
      } catch {}
    }
  }, []);

  return { activo, token, errorCarga, reintentar, reset, setContainer };
}

function HCaptchaWidget({
  hcaptcha,
  testId,
}: {
  hcaptcha: ReturnType<typeof useHCaptcha>;
  testId: string;
}) {
  if (!hcaptcha.activo) return null;
  return (
    <div className="space-y-2">
      <div ref={hcaptcha.setContainer} className="flex justify-center" data-testid={testId} />
      {hcaptcha.errorCarga && (
        <div
          role="alert"
          data-testid="hcaptcha-error"
          className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          <p>{MENSAJE_CAPTCHA_NO_CARGO}</p>
          <button
            type="button"
            onClick={hcaptcha.reintentar}
            className="min-h-11 font-semibold underline underline-offset-4"
            data-testid="hcaptcha-reintentar"
          >
            Reintentar
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * Clave temporal (alta directa o reset del coach): bloquear hasta que elija una definitiva.
 * `app_metadata` es la fuente de verdad del middleware; `user_metadata` queda por compatibilidad.
 */
function debeCambiarPassword(
  perfilFlag: boolean | null | undefined,
  user: { app_metadata?: Record<string, unknown>; user_metadata?: Record<string, unknown> },
): boolean {
  return (
    perfilFlag === true ||
    user.app_metadata?.must_change_password === true ||
    user.user_metadata?.must_change_password === true
  );
}

const MENSAJE_BAJA =
  "Tu cuenta está dada de baja. Si querés volver a entrenar, hablá con tu entrenador para que la reactive.";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTo = sanitizeRedirectTo(searchParams.get("redirectTo"), "/studio");
  // El middleware redirige a /login?forceChange=1 a quien ya tiene sesión pero aún no cambió su clave.
  const forceChangeParam = searchParams.get("forceChange");
  // El middleware redirige a /login?roleMismatch=1 a un ALUMNO que intenta entrar a Coach Studio.
  const roleMismatchParam = searchParams.get("roleMismatch") === "1";
  const recoveryParam = searchParams.get("recovery") === "1";
  const recoveryErrorParam = searchParams.get("recoveryError") === "1";
  // El proxy redirige a /login?baja=1 a un alumno en baja administrativa (GOZS-1374).
  const bajaParam = searchParams.get("baja") === "1";
  // `cerrarPorSesionVencida()` lleva a /login?sesionExpirada=1 ante un 401 (GOZS-1576).
  const sesionExpiradaParam = searchParams.get("sesionExpirada") === "1";
  const [showRoleMismatch, setShowRoleMismatch] = React.useState(roleMismatchParam);

  React.useEffect(() => {
    setShowRoleMismatch(roleMismatchParam);
  }, [roleMismatchParam]);

  // Precarga de ruta en Next sin disparar fetch() no autenticado (rebota 307 sin sesión).
  React.useEffect(() => {
    router.prefetch(redirectTo);
  }, [router, redirectTo]);

  const hcaptcha = useHCaptcha();

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  // Cuando se activa, se despliega la pantalla bloqueante de cambio de contraseña.
  const [cambioObligatorio, setCambioObligatorio] = React.useState<{ email: string | null } | null>(
    null,
  );

  // Caso "ya logueado pero con contraseña temporal": el middleware mandó a /login?forceChange=1.
  React.useEffect(() => {
    if (!forceChangeParam) return;
    let activo = true;
    (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (activo && data.user) {
        setCambioObligatorio({ email: data.user.email ?? null });
      }
    })();
    return () => {
      activo = false;
    };
  }, [forceChangeParam]);

  // Recuperación de contraseña: el enlace del email deja una sesión y pide la clave nueva.
  const [modoOlvide, setModoOlvide] = React.useState(false);
  const [resetEnviado, setResetEnviado] = React.useState(false);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const supabase = createClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email.trim().toLowerCase(),
        opcionesReset(`${window.location.origin}/auth/callback`, hcaptcha.token),
      );
      if (resetError) {
        hcaptcha.reset();
        setError(
          esErrorCaptcha(resetError)
            ? MENSAJE_CAPTCHA_RECHAZADO
            : "No pudimos enviar el email. Intentá de nuevo en unos minutos.",
        );
      } else {
        // Respuesta neutra: no revela si el email existe.
        setResetEnviado(true);
      }
    } catch {
      hcaptcha.reset();
      setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
    }
    setLoading(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const supabase = createClient();
      const { data, error: signInError } = await supabase.auth.signInWithPassword(
        argsSignIn(email.trim().toLowerCase(), password, hcaptcha.token),
      );

      if (signInError || !data.user) {
        hcaptcha.reset();
        setError(
          esErrorCaptcha(signInError)
            ? MENSAJE_CAPTCHA_RECHAZADO
            : "Email o contraseña incorrectos. Verificá tus datos e intentá de nuevo.",
        );
        setLoading(false);
        return;
      }

      // Enrutar según rol: priorizar claims de app_metadata (0 RTT a perfiles) y consultar
      // `perfiles` solo si falta el claim `rol`.
      const appMeta =
        data.user.app_metadata && typeof data.user.app_metadata === "object"
          ? (data.user.app_metadata as Record<string, unknown>)
          : null;
      const rolClaimRaw = typeof appMeta?.rol === "string" ? appMeta.rol.trim().toUpperCase() : "";
      const rolClaim =
        rolClaimRaw === "ALUMNO" || rolClaimRaw === "ENTRENADOR" || rolClaimRaw === "ADMIN"
          ? rolClaimRaw
          : null;
      // GOZS-1374: cuenta dada de baja por su entrenador → no entra (el proxy también lo frena).
      if (rolClaim === "ALUMNO" && appMeta?.estado_cuenta === "BAJA_ADMINISTRATIVA") {
        await supabase.auth.signOut();
        hcaptcha.reset();
        setError(MENSAJE_BAJA);
        setLoading(false);
        return;
      }
      const mustChangeClaim =
        typeof appMeta?.must_change_password === "boolean"
          ? appMeta.must_change_password
          : null;

      let perfil: { rol?: string | null; debe_cambiar_password?: boolean | null } | null = null;
      if (rolClaim) {
        // El trigger de cambio de clave borra `must_change_password`: claim ausente = false
        // (mismo criterio que `src/proxy.ts`). `perfiles` queda solo para quien no tiene `rol`.
        perfil = { rol: rolClaim, debe_cambiar_password: mustChangeClaim ?? false };
      } else if (debeCambiarPassword(null, data.user)) {
        perfil = { rol: rolClaim, debe_cambiar_password: true };
      } else {
        const { data: perfilDb } = await supabase
          .from("perfiles")
          .select("rol, debe_cambiar_password")
          .eq("id", data.user.id)
          .maybeSingle();
        perfil = perfilDb ?? (rolClaim ? { rol: rolClaim, debe_cambiar_password: null } : null);
      }

      // Primer login: si la clave es temporal, bloquear hasta que elija una definitiva.
      if (debeCambiarPassword(perfil?.debe_cambiar_password, data.user)) {
        setCambioObligatorio({ email: data.user.email ?? null });
        setLoading(false);
        return;
      }

      const destino = perfil?.rol === "ALUMNO" ? "/athlete" : redirectTo;

      // Navegación dura: garantiza que las cookies de sesión viajen a SSR y el middleware valide el rol.
      // Usa replace para que el botón "Atrás" del navegador no vuelva a la pantalla de login (D-L4).
      window.location.replace(destino);
    } catch {
      hcaptcha.reset();
      setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
      setLoading(false);
    }
  };

  if (recoveryParam) {
    return (
      <ForcePasswordChange
        recovery
        onSuccess={async (usuario) => {
          const rol = await rolTrasCambio(usuario);
          window.location.assign(rol === "ALUMNO" ? "/athlete" : "/studio");
        }}
      />
    );
  }

  if (modoOlvide) {
    return (
      <form onSubmit={handleReset} className="space-y-4" noValidate data-testid="reset-form">
        {resetEnviado ? (
          <p role="status" className="text-sm text-foreground" data-testid="reset-enviado">
            Si el email está registrado, te enviamos un enlace para restablecer tu contraseña.
            Revisá tu bandeja de entrada.
          </p>
        ) : (
          <>
            <div className="space-y-1.5">
              <label htmlFor="reset-email" className="block text-xs font-semibold text-foreground">
                Email
              </label>
              <input
                id="reset-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@email.com"
                className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
            {error && (
              <div
                role="alert"
                className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
              >
                {error}
              </div>
            )}
            <HCaptchaWidget hcaptcha={hcaptcha} testId="hcaptcha-reset" />
            <Button
              type="submit"
              size="lg"
              disabled={loading || !email || captchaBloqueaEnvio(hcaptcha.activo, hcaptcha.token)}
              className="w-full"
              data-testid="reset-submit"
            >
              {loading ? "Enviando..." : "Enviar enlace"}
            </Button>
          </>
        )}
        <button
          type="button"
          className="min-h-12 w-full text-xs font-semibold text-primary underline-offset-4 hover:underline"
          onClick={() => {
            setModoOlvide(false);
            setResetEnviado(false);
            setError(null);
          }}
        >
          Volver a iniciar sesión
        </button>
      </form>
    );
  }

  if (cambioObligatorio) {
    return (
      <ForcePasswordChange
        email={cambioObligatorio.email}
        // Con la clave definitiva ya activa, enruta según el rol del JWT rotado (fallback seguro: /athlete).
        onSuccess={async (usuario) => {
          const rol = await rolTrasCambio(usuario);
          window.location.assign(resolvePostPasswordChangeRedirect(rol, redirectTo));
        }}
      />
    );
  }

  if (showRoleMismatch) {
    return (
      <div className="space-y-4" data-testid="role-mismatch-banner">
        <div
          role="alert"
          className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs font-medium text-amber-900 dark:text-amber-200 space-y-2"
        >
          <div className="flex items-center gap-2 font-bold text-sm text-amber-800 dark:text-amber-300">
            <svg
              className="h-5 w-5 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
            <span>Acceso restringido a Coach Studio</span>
          </div>
          <p className="leading-relaxed">
            Tu cuenta actual es de Alumno. Para ingresar al Studio requerís una cuenta de Entrenador/Admin.
          </p>
        </div>

        <div className="space-y-2 pt-2">
          <Button
            type="button"
            size="lg"
            className="w-full"
            onClick={() => window.location.assign("/athlete")}
            data-testid="btn-volver-rutina"
          >
            Volver a mi rutina
          </Button>

          <Button
            type="button"
            variant="outline"
            size="lg"
            className="w-full"
            onClick={async () => {
              try {
                const supabase = createClient();
                await supabase.auth.signOut();
              } catch {}
              await cerrarSesionAlumno();
              setShowRoleMismatch(false);
              router.replace("/login");
            }}
            data-testid="btn-cerrar-sesion-otra-cuenta"
          >
            Cerrar sesión e ingresar con otra cuenta
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4" noValidate>
      <div className="space-y-1.5">
        <label htmlFor="email" className="block text-xs font-semibold text-foreground">
          Email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="tu@email.com"
          className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-xs font-semibold text-foreground">
          Contraseña
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
          className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
        />
      </div>

      {!error && sesionExpiradaParam && (
        <div
          role="status"
          data-testid="login-sesion-expirada"
          className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-900 dark:text-amber-200"
        >
          {MENSAJE_SESION_VENCIDA}
        </div>
      )}

      {(error || recoveryErrorParam || bajaParam) && (
        <div
          role="alert"
          data-testid={!error && bajaParam ? "login-cuenta-de-baja" : undefined}
          className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
        >
          {error ??
            (bajaParam
              ? MENSAJE_BAJA
              : "El enlace de recuperación venció o ya fue usado. Pedí uno nuevo.")}
        </div>
      )}

      <HCaptchaWidget hcaptcha={hcaptcha} testId="hcaptcha-login" />

      <Button
        type="submit"
        size="lg"
        disabled={loading || !email || !password || captchaBloqueaEnvio(hcaptcha.activo, hcaptcha.token)}
        className="w-full"
        data-testid="login-submit"
      >
        {loading ? "Ingresando..." : "Ingresar"}
      </Button>
      <button
        type="button"
        className="min-h-12 w-full text-xs font-semibold text-primary underline-offset-4 hover:underline"
        onClick={() => {
          setError(null);
          setModoOlvide(true);
        }}
        data-testid="olvide-password"
      >
        ¿Olvidaste tu contraseña?
      </button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-4 py-10">
      <div className="absolute right-4 top-4">
        <ThemeToggle showLabel />
      </div>

      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <span className="text-2xl font-black tracking-tight text-primary">GOZSter</span>
          <p className="mt-1 text-xs text-muted-foreground">Strength &amp; Coaching Platform</p>
        </div>

        <Card className="w-full">
          <CardHeader>
            <CardTitle>Iniciá sesión</CardTitle>
            <CardDescription>
              Accedé a Coach Studio o a tu app de entrenamiento con tu email y contraseña.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <React.Suspense fallback={null}>
              <LoginForm />
            </React.Suspense>
          </CardContent>
        </Card>

        <p className="mt-5 text-center text-xs text-muted-foreground">
          Tu entrenador te da de alta y te comparte tus credenciales. Al ingresar por primera vez vas
          a elegir tu contraseña definitiva.
        </p>
      </div>
    </main>
  );
}
