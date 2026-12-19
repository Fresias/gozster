import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// OPT-11 (c) (GOZS-1646): "quién soy" en caminos de datos sale de `idUsuarioValidado`, que reutiliza
// la identidad validada una vez por carga. Tras la carga inicial, escribir no hace otro
// `GET /auth/v1/user`. La guardia falla si aparece `auth.getUser(` fuera de la lista blanca.

vi.mock("@/lib/supabase/perezoso", () => ({
  supabaseSiCargado: () => null,
  obtenerSupabase: () => Promise.reject(new Error("se pasa el cliente explícito")),
  clienteNavegadorSiCargado: () => estado.cliente,
  obtenerClienteNavegador: () => Promise.resolve(estado.cliente),
}));
const estado = vi.hoisted(() => ({ cliente: null as unknown }));

import { idUsuarioValidado, olvidarIdentidadAlumno, publicarIdentidadValidada } from "@/lib/identidad-alumno";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { asignarRutinaAAlumno, compartirPlantillaConEntrenador } from "@/services/rutinas-service";

/**
 * Lista blanca: dónde `auth.getUser()` directo sigue siendo correcto.
 * - La validación en vivo una vez por carga, el login, el proxy y el código de servidor.
 * - `sesion-vencida.ts`: su trabajo es preguntar en vivo si la sesión sigue sirviendo.
 * - `email-sesion.ts`: necesita el email (no el id) y solo pregunta si `getSession()` no lo trae.
 * - `use-chat-store.ts` y `use-offline-queue.ts`: los cambian OPT-04 (chat) y OPT-06 (racha), según
 *   el reparto de la spec OPT-11; al hacerlo tienen que salir de esta lista.
 */
const LISTA_BLANCA = new Set([
  "src/lib/identidad-alumno.ts",
  "src/lib/session-scope.ts",
  "src/lib/sesion-vencida.ts",
  "src/lib/email-sesion.ts",
  "src/lib/supabase/studio-identity.ts",
  "src/app/login/page.tsx",
  "src/app/api/coach/entrenadores/route.ts",
  "src/proxy.ts",
  "src/store/use-chat-store.ts",
  "src/store/use-offline-queue.ts",
]);

function archivosDeCodigo(dir: string): string[] {
  const salida: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) {
      if (nombre === "__tests__" || nombre === "test-utils" || nombre === "node_modules") continue;
      salida.push(...archivosDeCodigo(ruta));
    } else if (/\.(ts|tsx)$/.test(nombre) && !/\.(spec|test)\.tsx?$/.test(nombre)) {
      salida.push(ruta);
    }
  }
  return salida;
}

/** Usos reales (no comentarios) de `auth.getUser(` en el archivo. */
function usosDeGetUser(codigo: string): number {
  return codigo
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => !l.startsWith("//") && !l.startsWith("*") && !l.startsWith("/*"))
    .filter((l) => /auth\??\.getUser\(/.test(l)).length;
}

describe("OPT-11 (c) · guardia de auth.getUser()", () => {
  it("ningún archivo de src/ fuera de la lista blanca llama a auth.getUser() directo", () => {
    const raiz = process.cwd();
    const infractores = archivosDeCodigo(join(raiz, "src"))
      .map((f) => relative(raiz, f).split(sep).join("/"))
      .filter((f) => !LISTA_BLANCA.has(f))
      .filter((f) => usosDeGetUser(readFileSync(join(raiz, f), "utf8")) > 0);
    expect(infractores).toEqual([]);
  });

  it("la guardia detecta un uso nuevo (y no cuenta los comentarios)", () => {
    expect(usosDeGetUser("const { data } = await supabase.auth.getUser();")).toBe(1);
    expect(usosDeGetUser("// antes: supabase.auth.getUser()\n * `auth.getUser()` en doc")).toBe(0);
  });
});

function clienteFalso(id: string | null) {
  const getUser = vi.fn(async () => ({ data: { user: id ? { id } : null }, error: null }));
  let escucha: ((evento: string, sesion: { user?: { id?: string } | null } | null) => void) | null = null;
  const inserts: Array<{ tabla: string; fila: Record<string, unknown> }> = [];
  const cliente = {
    auth: {
      getUser,
      onAuthStateChange: (cb: typeof escucha) => {
        escucha = cb;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
    rpc: vi.fn(async () => ({ data: null, error: { code: "XX000", message: "falla" } })),
    from: (tabla: string) => ({
      insert: async (fila: Record<string, unknown>) => {
        inserts.push({ tabla, fila });
        return { error: null };
      },
      select: () => ({ single: async () => ({ data: { id: "c1" }, error: null }) }),
    }),
  };
  return { cliente, getUser, inserts, emitir: (e: string, uid: string | null) => escucha?.(e, uid ? { user: { id: uid } } : null) };
}

beforeEach(() => {
  olvidarIdentidadAlumno();
});

describe("OPT-11 (c) · caminos de escritura sin GET /auth/v1/user", () => {
  it("con la identidad publicada por el servidor, registrar un error no valida por red", async () => {
    const f = clienteFalso("coach-1");
    estado.cliente = f.cliente;
    publicarIdentidadValidada(f.cliente, "coach-1");
    const ok = await reportarErrorApp({ contexto: "prueba", mensajeHumano: "algo falló", error: new Error("x") });
    expect(ok).toBe(true);
    expect(f.getUser).not.toHaveBeenCalled();
    expect(f.inserts[0]?.fila.usuario_id).toBe("coach-1");
  });

  it("asignar rutina que falla deja el error con el id publicado, sin validar por red", async () => {
    const f = clienteFalso("coach-1");
    publicarIdentidadValidada(f.cliente, "coach-1");
    await expect(asignarRutinaAAlumno("plan-1", "alumno-1", f.cliente as never)).rejects.toThrow();
    expect(f.getUser).not.toHaveBeenCalled();
    expect(f.inserts.find((i) => i.tabla === "errores_app")?.fila.usuario_id).toBe("coach-1");
  });

  it("compartir una plantilla toma el autor de la identidad publicada", async () => {
    const f = clienteFalso("coach-1");
    publicarIdentidadValidada(f.cliente, "coach-1");
    await expect(compartirPlantillaConEntrenador("plan-1", "coach-1", null, f.cliente as never)).rejects.toThrow(
      "No podés compartir una plantilla contigo mismo.",
    );
    expect(f.getUser).not.toHaveBeenCalled();
  });

  it("sin identidad publicada valida una sola vez por carga y después la reutiliza", async () => {
    const f = clienteFalso("coach-1");
    expect(await idUsuarioValidado(f.cliente)).toBe("coach-1");
    expect(await idUsuarioValidado(f.cliente)).toBe("coach-1");
    expect(f.getUser).toHaveBeenCalledTimes(1);
  });

  it("tras cambiar de usuario la escritura usa el id nuevo", async () => {
    const f = clienteFalso("coach-2");
    estado.cliente = f.cliente;
    publicarIdentidadValidada(f.cliente, "coach-1");
    expect(await idUsuarioValidado(f.cliente)).toBe("coach-1");
    // Otra cuenta entra en la misma pestaña sin recargar.
    f.emitir("SIGNED_IN", "coach-2");
    await reportarErrorApp({ contexto: "prueba", mensajeHumano: "algo falló", error: new Error("x") });
    expect(f.inserts.at(-1)?.fila.usuario_id).toBe("coach-2");
  });

  it("sin cliente con auth devuelve null y no lanza", async () => {
    expect(await idUsuarioValidado({})).toBeNull();
  });
});
