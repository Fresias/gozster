import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// GOZS-1710: el stub E2E aplica el mismo CHECK que registro_sesiones_motivo_cambio_dia_check:
// acepta ORDEN_ENTRENADOR y rebota un motivo desconocido con 23514.

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen({ port: 0, host: "127.0.0.1" }, () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

function startStub(stubPath: string, port: number): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [stubPath], {
      env: { ...process.env, STUB_PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const onData = (chunk: Buffer) => {
      output += chunk.toString("utf8");
      if (output.includes(`supabase-stub en :${port}`)) {
        proc.stdout?.off("data", onData);
        proc.stderr?.off("data", onData);
        resolve(proc);
      }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("error", reject);
    proc.on("exit", (code) => reject(new Error(`supabase-stub salió antes de iniciar (code=${code}): ${output}`)));
  });
}

const FIXTURE = JSON.parse(readFileSync(path.resolve(process.cwd(), "tests/e2e/fixtures/athlete-v7.json"), "utf8"));

describe("GOZS-1710 · stub E2E: motivo ORDEN_ENTRENADOR en registrar_entrenamiento_lote", () => {
  let stubProc: ChildProcess | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    stubProc = await startStub(path.resolve(process.cwd(), "tests/e2e/supabase-stub.mjs"), port);
    const put = await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(FIXTURE),
    });
    expect(put.ok).toBe(true);
  });

  afterAll(() => {
    if (stubProc && !stubProc.killed) stubProc.kill();
    stubProc = null;
  });

  const lote = (sesionId: string, motivo: string) =>
    fetch(`${baseUrl}/rest/v1/rpc/registrar_entrenamiento_lote`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: "anon-e2e" },
      body: JSON.stringify({
        p_lote: {
          sesion: {
            id: sesionId,
            dia_id: FIXTURE.dias_rutina[1].id,
            dia_sugerido_id: FIXTURE.dias_rutina[0].id,
            motivo_cambio_dia: motivo,
            estado: "COMPLETADA",
          },
          series: [],
        },
      }),
    });

  it("acepta ORDEN_ENTRENADOR y la sesión queda con ese motivo", async () => {
    const res = await lote("00000000-0000-4000-8000-000001710001", "ORDEN_ENTRENADOR");
    expect(res.status).toBe(200);
    const filas = await (
      await fetch(`${baseUrl}/rest/v1/registro_sesiones?select=*&id=eq.00000000-0000-4000-8000-000001710001`, {
        headers: { apikey: "anon-e2e" },
      })
    ).json();
    expect(filas).toEqual([expect.objectContaining({ motivo_cambio_dia: "ORDEN_ENTRENADOR", estado: "COMPLETADA" })]);
  });

  it("rebota un motivo desconocido con 23514, como la base", async () => {
    const res = await lote("00000000-0000-4000-8000-000001710002", "PEREZA");
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("23514");
  });
});
