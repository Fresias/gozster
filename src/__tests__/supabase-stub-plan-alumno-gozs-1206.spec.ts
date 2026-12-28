import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fetchPlanAlumno } from "@/services/plan-alumno-service";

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

const FIXTURE = JSON.parse(
  readFileSync(path.resolve(process.cwd(), "tests/e2e/fixtures/athlete-v7.json"), "utf8"),
);

// Trampa GOZS-1206: con el embed de GOZS-1255 sin soporte en el stub, el alumno del fixture
// quedaba «sin plan» y todos los E2E del alumno fallaban en Inicio sin probar nada.
describe("GOZS-1206 · el stub E2E resuelve el plan del alumno que pide fetchPlanAlumno", () => {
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

  it("devuelve el plan ACTIVO de athlete-v7.json con sus días, ejercicios en rutina y ejercicios", async () => {
    const client = createClient(baseUrl, "anon-e2e", { auth: { persistSession: false, autoRefreshToken: false } });
    const alumnoId: string = FIXTURE.user.id;
    const planFixture = FIXTURE.planes_entrenamiento.find(
      (p: { alumno_id: string; estado: string }) => p.alumno_id === alumnoId && p.estado === "ACTIVO",
    );
    const diasFixture = FIXTURE.dias_rutina.filter((d: { plan_id: string }) => d.plan_id === planFixture.id);
    const diaIds = new Set(diasFixture.map((d: { id: string }) => d.id));
    const eersFixture = FIXTURE.ejercicios_en_rutina.filter((er: { dia_id: string }) => diaIds.has(er.dia_id));

    const dataset = await fetchPlanAlumno(alumnoId, client as never);

    expect(dataset).not.toBeNull();
    expect(dataset!.alumnos.map((a) => a.id)).toEqual([alumnoId]);
    expect(dataset!.planes.map((p) => p.id)).toEqual([planFixture.id]);
    expect(dataset!.dias.map((d) => d.id).sort()).toEqual(diasFixture.map((d: { id: string }) => d.id).sort());
    expect(dataset!.ejerciciosEnRutina.map((er) => er.id).sort()).toEqual(
      eersFixture.map((er: { id: string }) => er.id).sort(),
    );
    const ejercicioIds = new Set(eersFixture.map((er: { ejercicio_id: string }) => er.ejercicio_id));
    expect(new Set(dataset!.ejercicios.map((e) => e.id))).toEqual(ejercicioIds);
    expect(dataset!.dias.map((d) => d.orden)).toEqual([...dataset!.dias.map((d) => d.orden)].sort((a, b) => a - b));
  });
});
