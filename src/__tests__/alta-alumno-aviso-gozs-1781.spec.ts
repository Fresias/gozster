import { describe, expect, it, vi } from "vitest";
import { crearHandler, type AltaAlumnoDeps } from "../../supabase/functions/alta-alumno-directa/handler";
import { payloadPara, procesarCola, type PushPayload } from "../../supabase/functions/enviar-push/handler";

// GOZS-1781 · alta de un alumno por un COACH: alta-alumno-directa llama a registrar_aviso_alta_alumno
// (aviso en Studio con nombres + push ALTA_ALUMNO) y enviar-push manda un texto genérico, sin nombres.

const COACH = "coach-1";
const NUEVO = "alumno-nuevo";
const ORIGEN = "https://gozster.vercel.app";

function deps(over: Partial<AltaAlumnoDeps> = {}) {
  return {
    usuarioDesdeToken: vi.fn(async (t: string) => (t === "tok-coach" ? COACH : t === "tok-admin" ? "admin-1" : null)),
    rolDePerfil: vi.fn(async (id: string) => (id === COACH ? "ENTRENADOR" : "ADMIN")),
    organizacionDe: vi.fn(async () => "org-gozs"),
    crearUsuario: vi.fn(async () => ({ id: NUEVO })),
    upsertPerfil: vi.fn(async () => true),
    eliminarUsuario: vi.fn(async () => {}),
    enviarCredenciales: vi.fn(async () => true),
    registrarAvisoAlta: vi.fn(async () => 1),
    ...over,
  } satisfies AltaAlumnoDeps;
}

const post = (body: unknown, token: string) =>
  new Request("https://x/functions/v1/alta-alumno-directa", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });

describe("GOZS-1781 · alta-alumno-directa avisa al head coach", () => {
  it("Gherkin 3: un COACH da de alta un alumno → se registra el aviso con el alumno nuevo y el coach, después del perfil", async () => {
    const orden: string[] = [];
    const d = deps({
      upsertPerfil: vi.fn(async () => {
        orden.push("perfil");
        return true;
      }),
      registrarAvisoAlta: vi.fn(async () => {
        orden.push("aviso");
        return 1;
      }),
    });
    const res = await crearHandler(d, ORIGEN)(post({ email: "nuevo@ficticio.ar", nombre_completo: "Nico Nuevo" }, "tok-coach"));
    expect(res.status).toBe(201);
    expect(d.registrarAvisoAlta).toHaveBeenCalledWith(NUEVO, COACH);
    // El perfil (con el alumno asignado al coach) existe antes del aviso: la base lo verifica.
    expect(orden).toEqual(["perfil", "aviso"]);
  });

  it("si el aviso falla, el alta igual queda hecha (best effort)", async () => {
    const d = deps({ registrarAvisoAlta: vi.fn(async () => Promise.reject(new Error("caída"))) });
    const res = await crearHandler(d, ORIGEN)(post({ email: "nuevo@ficticio.ar" }, "tok-coach"));
    expect(res.status).toBe(201);
    expect(d.eliminarUsuario).not.toHaveBeenCalled();
  });

  it("sin perfil no hay aviso; un alta de entrenador auxiliar tampoco avisa", async () => {
    const sinPerfil = deps({ upsertPerfil: vi.fn(async () => false) });
    expect((await crearHandler(sinPerfil, ORIGEN)(post({ email: "n@ficticio.ar" }, "tok-coach"))).status).toBe(500);
    expect(sinPerfil.registrarAvisoAlta).not.toHaveBeenCalled();

    const aux = deps();
    expect((await crearHandler(aux, ORIGEN)(post({ email: "aux@ficticio.ar", rol: "ENTRENADOR_AUXILIAR" }, "tok-admin"))).status).toBe(201);
    expect(aux.registrarAvisoAlta).not.toHaveBeenCalled();
  });
});

describe("GOZS-1781 · push ALTA_ALUMNO genérico", () => {
  it("texto sin nombres que lleva a Equipo (donde está el aviso con nombres y el cobro pendiente)", () => {
    expect(payloadPara(1, "ALTA_ALUMNO")).toEqual({
      title: "GOZSter",
      body: "Hay un alumno nuevo en tu equipo.",
      url: "/studio/equipo",
      tag: "gozs-alta-alumno",
    });
    expect(payloadPara(3, "ALTA_ALUMNO").body).toBe("Hay 3 alumnos nuevos en tu equipo.");
    // Antes de GOZS-1781 caía en el texto de chat («Tenés un mensaje nuevo.»).
    expect(payloadPara(1, "ALTA_ALUMNO").body).not.toMatch(/mensaje/);
  });

  it("la cola manda al head coach un push ALTA_ALUMNO sin el nombre del alumno ni del coach", async () => {
    const enviados: PushPayload[] = [];
    const r = await procesarCola({
      reclamarPendientes: async () => [{ id: "p1", destinatario_id: "hc-1", tipo: "ALTA_ALUMNO" }],
      suscripciones: async () => [{ id: "s1", usuario_id: "hc-1", endpoint: "https://push.test/1", p256dh: "k", auth: "a" }],
      enviar: async (_s, payload) => {
        enviados.push(payload);
        return 201;
      },
      eliminarSuscripciones: async () => {},
    });
    expect(r.enviados).toBe(1);
    expect(enviados).toEqual([payloadPara(1, "ALTA_ALUMNO")]);
    expect(JSON.stringify(enviados)).not.toMatch(/Nico|Nuevo|coach-1/);
  });
});
