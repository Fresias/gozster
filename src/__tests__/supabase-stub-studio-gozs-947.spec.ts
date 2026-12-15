import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { construirFixturesStudio } from "../../tests/e2e/helpers/studio-fixtures";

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
        cleanup();
        resolve(proc);
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`supabase-stub salió antes de iniciar (code=${code}): ${output}`));
    };
    const cleanup = () => {
      proc.stdout?.off("data", onData);
      proc.stderr?.off("data", onData);
      proc.off("error", onError);
      proc.off("exit", onExit);
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.on("error", onError);
    proc.on("exit", onExit);
  });
}

describe("GOZS-947 · Ampliación de tests/e2e/supabase-stub.mjs para Coach Studio", () => {
  let stubProc: ChildProcess | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const stubPath = path.resolve(process.cwd(), "tests/e2e/supabase-stub.mjs");
    stubProc = await startStub(stubPath, port);
  });

  afterAll(() => {
    if (stubProc && !stubProc.killed) {
      stubProc.kill();
    }
    stubProc = null;
  });

  beforeEach(async () => {
    await fetch(`${baseUrl}/__e2e/fixtures`, { method: "DELETE" });
  });

  it("mantiene base vacía limpia cuando solo hay rol staff (sin fuga de datos demo)", async () => {
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rol: "ADMIN", perfil: { nombre_completo: "Staff E2E" } }),
    });

    for (const url of [
      "/rest/v1/perfiles?rol=eq.ALUMNO",
      "/rest/v1/cobros?select=*",
      "/rest/v1/clases?select=*",
      "/rest/v1/v_dolor_activo?select=*",
      "/rest/v1/v_estado_alumno?select=*",
      "/rest/v1/v_prs?select=*",
    ]) {
      const res = await fetch(`${baseUrl}${url}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    }
  });

  it("filtra perfiles según PostgREST: cobros sin filtro ve alumnos y consulta de staff con or=(...) nunca devuelve alumnos", async () => {
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle.fixtures),
    });

    // Consulta de profesores con or=(...) sin rol.eq.ALUMNO (escenario trampa GOZS-1213)
    const staffOrRes = await fetch(
      `${baseUrl}/rest/v1/perfiles?select=id,nombre_completo,rol&or=(rol.eq.ENTRENADOR,rol.eq.ADMIN)`,
    );
    const staffOr = (await staffOrRes.json()) as Array<{ rol: string }>;
    expect(staffOr.length).toBeGreaterThanOrEqual(2);
    expect(staffOr.every((r) => r.rol === "ADMIN" || r.rol === "ENTRENADOR")).toBe(true);

    // Consulta de alumnos con or=(rol.eq.ALUMNO,profesor_asignado_id.not.is.null)
    const alumnosOrRes = await fetch(
      `${baseUrl}/rest/v1/perfiles?select=id,rol&or=(rol.eq.ALUMNO,profesor_asignado_id.not.is.null)`,
    );
    const alumnosOr = (await alumnosOrRes.json()) as Array<{ rol: string }>;
    expect(alumnosOr).toHaveLength(40);
    expect(alumnosOr.every((r) => r.rol === "ALUMNO")).toBe(true);

    // Consulta sin filtro (usada por /studio/cobros) incluye todos los alumnos + staff
    const cobrosPerfilesRes = await fetch(
      `${baseUrl}/rest/v1/perfiles?select=id,nombre_completo,email,telefono`,
    );
    const cobrosPerfiles = (await cobrosPerfilesRes.json()) as Array<{ id: string }>;
    expect(cobrosPerfiles.some((p) => p.id === bundle.ids.lucasId)).toBe(true);
    expect(cobrosPerfiles.some((p) => p.id === bundle.ids.martinaId)).toBe(true);
  });

  it("resuelve or=(...) con cláusulas in.(a,b) anidadas y PGRST116 en single vacío", async () => {
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle.fixtures),
    });

    const planesRes = await fetch(
      `${baseUrl}/rest/v1/planes_entrenamiento?select=id,alumno_id&or=(alumno_id.is.null,alumno_id.in.(${bundle.ids.lucasId},${bundle.ids.martinaId}))`,
    );
    const planes = (await planesRes.json()) as Array<{ alumno_id: string | null }>;
    expect(planes.length).toBeGreaterThanOrEqual(3);
    expect(
      planes.every(
        (p) => p.alumno_id === null || p.alumno_id === bundle.ids.lucasId || p.alumno_id === bundle.ids.martinaId,
      ),
    ).toBe(true);

    // maybeSingle / single vacío devuelve 406 con code PGRST116
    const emptySingle = await fetch(
      `${baseUrl}/rest/v1/alumno_cuestionario_inicial?select=*&alumno_id=eq.${bundle.ids.ezequielId}`,
      { headers: { accept: "application/vnd.pgrst.object+json" } },
    );
    expect(emptySingle.status).toBe(406);
    const body = (await emptySingle.json()) as { code?: string };
    expect(body.code).toBe("PGRST116");
  });

  it("resuelve joins de sesiones+series+ejercicios, reservas+perfiles, clases_profesores y auditoria_cambios", async () => {
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle.fixtures),
    });

    const sesionesRes = await fetch(
      `${baseUrl}/rest/v1/registro_sesiones?select=*,registro_series(*,ejercicios(nombre))&alumno_id=eq.${bundle.ids.lucasId}&order=fecha.desc`,
    );
    const sesiones = (await sesionesRes.json()) as Array<{
      registro_series: Array<{ ejercicios: { nombre: string } | null }>;
    }>;
    expect(sesiones.length).toBe(6);
    expect(sesiones[0]!.registro_series.length).toBeGreaterThan(0);
    expect(sesiones[0]!.registro_series[0]!.ejercicios?.nombre).toBeTruthy();

    const reservasRes = await fetch(`${baseUrl}/rest/v1/reservas?select=*,perfiles(nombre_completo)`);
    const reservas = (await reservasRes.json()) as Array<{ perfiles: { nombre_completo: string } | null }>;
    expect(reservas.length).toBeGreaterThanOrEqual(15);
    expect(reservas[0]!.perfiles?.nombre_completo).toBeTruthy();

    const profesRes = await fetch(
      `${baseUrl}/rest/v1/clases_profesores?select=clase_id,profesor_id,perfiles(nombre_completo)`,
    );
    const profes = (await profesRes.json()) as Array<{ perfiles: { nombre_completo: string } | null }>;
    expect(profes.length).toBe(10);
    expect(profes[0]!.perfiles?.nombre_completo).toBeTruthy();

    const auditRes = await fetch(
      `${baseUrl}/rest/v1/auditoria_cambios?select=id,entidad,autor:perfiles!auditoria_cambios_autorizado_por_fkey(nombre_completo)`,
    );
    const audit = (await auditRes.json()) as Array<{ autor: { nombre_completo: string } | null }>;
    expect(audit.length).toBeGreaterThanOrEqual(3);
    expect(audit[0]!.autor?.nombre_completo).toBeTruthy();
  });

  it("deriva v_dolor_activo y v_estado_alumno y ejecuta RPCs registrar_pago, cancelar_clase_con_aviso y actualizar_estado_dolor", async () => {
    // Usa una fecha de referencia distinta del reloj real (como `page.clock.setFixedTime(...)` en recetas Studio v3)
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-04-20T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle.fixtures),
    });

    // v_estado_alumno derivado automáticamente (32 al día de 40)
    const estadoRes = await fetch(`${baseUrl}/rest/v1/v_estado_alumno?select=alumno_id,estado,al_dia`);
    const estados = (await estadoRes.json()) as Array<{ al_dia: boolean; estado: string }>;
    expect(estados).toHaveLength(40);
    expect(estados.filter((e) => e.al_dia).length).toBe(32);

    // v_dolor_activo derivado + actualizar_estado_dolor muta estado y oculta resueltos
    const dolorAntesRes = await fetch(`${baseUrl}/rest/v1/v_dolor_activo?select=*&order=eva.desc`);
    const dolorAntes = (await dolorAntesRes.json()) as Array<{
      id: string;
      alumno_id: string;
      eva: number;
      nivel: string;
    }>;
    expect(dolorAntes[0]!.alumno_id).toBe(bundle.ids.martinaId);
    expect(dolorAntes[0]!.eva).toBe(8);
    expect(dolorAntes[0]!.nivel).toBe("alto");

    const updDolorRes = await fetch(`${baseUrl}/rest/v1/rpc/actualizar_estado_dolor`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        p_reporte_id: dolorAntes[0]!.id,
        p_nuevo_estado: "RESUELTO",
        p_nota: "Resuelto en control",
      }),
    });
    expect(updDolorRes.status).toBe(200);

    const dolorDespuesRes = await fetch(`${baseUrl}/rest/v1/v_dolor_activo?select=id`);
    const dolorDespues = (await dolorDespuesRes.json()) as Array<{ id: string }>;
    expect(dolorDespues.some((d) => d.id === dolorAntes[0]!.id)).toBe(false);

    // registrar_pago actualiza cobro y crea pago confirmado
    const cobrosPendRes = await fetch(`${baseUrl}/rest/v1/cobros?select=*&estado=eq.PENDIENTE`);
    const cobrosPend = (await cobrosPendRes.json()) as Array<{ id: string }>;
    expect(cobrosPend.length).toBe(3);

    const regPagoRes = await fetch(`${baseUrl}/rest/v1/rpc/registrar_pago`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        p_cobro_id: cobrosPend[0]!.id,
        p_monto: 25000,
        p_metodo: "TRANSFERENCIA",
        p_nota: "Pago de prueba",
      }),
    });
    expect(regPagoRes.status).toBe(200);
    const cobroPagado = (await regPagoRes.json()) as { estado: string; monto: number };
    expect(cobroPagado.estado).toBe("PAGADO");
    expect(cobroPagado.monto).toBe(25000);

    // cancelar_clase_con_aviso actualiza clase a CANCELADA
    const claseProgramada = bundle.clases.find((c) => c.estado === "PROGRAMADA")!;
    const cancelRes = await fetch(`${baseUrl}/rest/v1/rpc/cancelar_clase_con_aviso`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        p_clase_id: claseProgramada.id,
        p_motivo: "Feriado local",
        p_pushear_inicio: true,
      }),
    });
    expect(cancelRes.status).toBe(200);
    const claseCancelada = (await cancelRes.json()) as { estado: string; motivo_cancelacion: string };
    expect(claseCancelada.estado).toBe("CANCELADA");
    expect(claseCancelada.motivo_cancelacion).toBe("Feriado local");

    // listar_entrenadores_staff devuelve staff
    const staffRpcRes = await fetch(`${baseUrl}/rest/v1/rpc/listar_entrenadores_staff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(staffRpcRes.status).toBe(200);
    const staffRpc = (await staffRpcRes.json()) as Array<{ id: string; nombre_completo: string }>;
    expect(staffRpc.length).toBeGreaterThanOrEqual(2);
  });

  it("respeta opt-in en feriados_en_rango y asignar_suscripcion_y_cobro, paginación Range y DELETE genérico", async () => {
    // Sin fixtures de feriados ni cobros: compatibilidad hacia atrás (no muta contrataciones ni dispara loop)
    const contratacionPrevia = {
      id: "cccccccc-0000-4000-8000-000000000c01",
      alumno_id: "bbbbbbbb-0000-4000-8000-000000000b01",
      estado: "ACTIVA",
      fecha_fin: "2026-12-10",
    };
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rol: "ADMIN", contrataciones: [contratacionPrevia] }),
    });

    const feriadosDefault = await fetch(`${baseUrl}/rest/v1/rpc/feriados_en_rango`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ p_desde: "2026-01-01", p_hasta: "2026-12-31" }),
    });
    expect(await feriadosDefault.json()).toEqual({});

    await fetch(`${baseUrl}/rest/v1/rpc/asignar_suscripcion_y_cobro`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ p_alumno_id: contratacionPrevia.alumno_id, p_monto: 15000 }),
    });
    const contratacionesSinCobros = (await (
      await fetch(`${baseUrl}/rest/v1/contrataciones?select=id,fecha_fin`)
    ).json()) as Array<{ id: string; fecha_fin: string }>;
    expect(contratacionesSinCobros).toEqual([contratacionPrevia]);

    // Con fixtures explícitos: feriados_en_rango, asignar_suscripcion_y_cobro, Range y DELETE funcionan
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...bundle.fixtures,
        feriados: [{ fecha: "2026-12-08", nombre: "Inmaculada Concepción", tipo: "inamovible" }],
      }),
    });

    const feriadosOptIn = await fetch(`${baseUrl}/rest/v1/rpc/feriados_en_rango`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ p_desde: "2026-12-01", p_hasta: "2026-12-31" }),
    });
    expect(await feriadosOptIn.json()).toEqual([
      { fecha: "2026-12-08", nombre: "Inmaculada Concepción", tipo: "inamovible" },
    ]);

    const asignarRes = await fetch(`${baseUrl}/rest/v1/rpc/asignar_suscripcion_y_cobro`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        p_alumno_id: bundle.ids.lucasId,
        p_actividad: "BOXEO",
        p_monto: 18000,
        p_pagado: true,
        p_medio_pago: "EFECTIVO",
      }),
    });
    expect(asignarRes.status).toBe(200);
    const asignado = (await asignarRes.json()) as Array<{ contratacion_id: string; cobro_id: string; pago_id: string }>;
    expect(asignado[0]?.contratacion_id).toBeTruthy();
    expect(asignado[0]?.cobro_id).toBeTruthy();
    expect(asignado[0]?.pago_id).toBeTruthy();

    // Header Range pagina los resultados
    const rangeRes = await fetch(`${baseUrl}/rest/v1/perfiles?select=id&rol=eq.ALUMNO`, {
      headers: { Range: "0-4" },
    });
    expect((await rangeRes.json()) as unknown[]).toHaveLength(5);

    // DELETE remueve la fila filtrada
    const delRes = await fetch(`${baseUrl}/rest/v1/cobros?id=eq.${asignado[0]!.cobro_id}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    const verifyDeleted = (await (
      await fetch(`${baseUrl}/rest/v1/cobros?select=id&id=eq.${asignado[0]!.cobro_id}`)
    ).json()) as unknown[];
    expect(verifyDeleted).toEqual([]);
  });

  it("GOZS-1538 · expone rpc/bootstrap_studio con las 8 claves de contadores y conserva compatibilidad hacia atrás", async () => {
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bundle.fixtures),
    });

    const bootRes = await fetch(`${baseUrl}/rest/v1/rpc/bootstrap_studio`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ p_limite: 50, p_filtro: { pestana: "activos" } }),
    });
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as {
      user_id: string;
      rol: string;
      nombre_completo: string;
      acceso_financiero: boolean;
      dataset: { alumnos: unknown[] };
      directorio_p1: { filas: unknown[]; siguiente: unknown } | null;
      contadores: Record<string, number> | null;
    };

    const dsRes = await fetch(`${baseUrl}/rest/v1/rpc/obtener_dataset_studio`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(dsRes.status).toBe(200);
    const ds = (await dsRes.json()) as { alumnos: unknown[] };

    expect(boot.user_id).toBeTruthy();
    expect(boot.rol).toBeTruthy();
    expect(boot.dataset.alumnos).toHaveLength(ds.alumnos.length);
    expect(boot.directorio_p1).not.toBeNull();
    expect(Array.isArray(boot.directorio_p1!.filas)).toBe(true);
    expect(Object.keys(boot.contadores ?? {}).sort()).toEqual([
      "activos",
      "al_dia",
      "baja",
      "debe",
      "inactivos",
      "nuevos",
      "pendiente",
      "todos",
    ]);

    // Cuando el rol es ALUMNO, omite directorio_p1 y contadores (null).
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ rol: "ALUMNO", perfil: { nombre_completo: "Alumno E2E" } }),
    });
    const alumnoRes = await fetch(`${baseUrl}/rest/v1/rpc/bootstrap_studio`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(alumnoRes.status).toBe(200);
    const alumnoBoot = (await alumnoRes.json()) as { rol: string; directorio_p1: unknown; contadores: unknown };
    expect(alumnoBoot.rol).toBe("ALUMNO");
    expect(alumnoBoot.directorio_p1).toBeNull();
    expect(alumnoBoot.contadores).toBeNull();
  });

  it("GOZS-1542 · expone rpc/sync_studio con control de versiones, delta parcial e invalidación por acceso_financiero", async () => {
    const bundle = construirFixturesStudio({ fechaRef: new Date("2026-12-07T15:00:00.000Z") });
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...bundle.fixtures,
        rol: "ENTRENADOR",
        perfil: { nombre_completo: "Coach Stub 1542", acceso_financiero: false },
      }),
    });

    type SyncPayload = {
      sin_cambios: boolean;
      versiones: Record<string, string>;
      bloques: {
        perfil?: { user_id: string; rol: string; nombre_completo: string; acceso_financiero: boolean };
        staff?: unknown[];
        planes_membresia?: Array<{ id: string; precio: number | null; nombre: string }>;
        contadores?: Record<string, number>;
        directorio_p1?: { filas: Array<{ id: string; cuota: string | null }>; siguiente: unknown };
      };
    };

    const callSync = async (p_versiones: Record<string, string> | null): Promise<SyncPayload> => {
      const res = await fetch(`${baseUrl}/rest/v1/rpc/sync_studio`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ p_versiones }),
      });
      expect(res.status).toBe(200);
      return (await res.json()) as SyncPayload;
    };

    // 1) Primera sincronización (sin versiones)
    const r1 = await callSync(null);
    expect(r1.sin_cambios).toBe(false);
    expect(Object.keys(r1.versiones).sort()).toEqual([
      "catalogo",
      "directorio",
      "perfil",
      "planes_membresia",
      "staff",
    ]);
    expect(r1.bloques.perfil?.acceso_financiero).toBe(false);
    expect(r1.bloques.planes_membresia?.every((p) => p.precio === null)).toBe(true);
    expect(r1.bloques.directorio_p1?.filas.every((f) => f.cuota === null)).toBe(true);

    // 2) Sin cambios -> sin_cambios: true, bloques: {} y < 400 bytes
    const r2 = await callSync(r1.versiones);
    expect(r2.sin_cambios).toBe(true);
    expect(r2.bloques).toEqual({});
    expect(Buffer.byteLength(JSON.stringify(r2), "utf8")).toBeLessThan(400);

    // 3) Actualización solo de planes_membresia -> devuelve solo bloque planes_membresia
    const planesActualizados = (bundle.fixtures.planes_membresia as Array<Record<string, unknown>>).map((p, idx) =>
      idx === 0 ? { ...p, precio: 99999, updated_at: "2026-12-15T12:00:00Z" } : p,
    );
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...bundle.fixtures,
        rol: "ENTRENADOR",
        perfil: { nombre_completo: "Coach Stub 1542", acceso_financiero: false },
        planes_membresia: planesActualizados,
      }),
    });
    const r3 = await callSync(r1.versiones);
    expect(r3.sin_cambios).toBe(false);
    expect(Object.keys(r3.bloques)).toEqual(["planes_membresia"]);

    // 4) Cambio de acceso_financiero false -> true invalida perfil, planes_membresia y directorio
    await fetch(`${baseUrl}/__e2e/fixtures`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        ...bundle.fixtures,
        rol: "ENTRENADOR",
        perfil: { nombre_completo: "Coach Stub 1542", acceso_financiero: true },
        planes_membresia: planesActualizados,
      }),
    });
    const r4 = await callSync(r3.versiones);
    expect(r4.sin_cambios).toBe(false);
    expect(r4.bloques.perfil?.acceso_financiero).toBe(true);
    expect(r4.bloques.planes_membresia?.some((p) => p.precio === 99999)).toBe(true);
    expect(r4.bloques.directorio_p1).toBeDefined();
    expect(r4.bloques.contadores).toBeDefined();
  });
});
