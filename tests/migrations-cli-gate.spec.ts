import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  ejecutarCheckMigraciones,
  evaluarParidadMigraciones,
  formatearReporteError,
  listarVersionesLocales,
  parsearSalidaMigrationList,
  X1_MIGRATION_VERSION,
} from "../scripts/check-supabase-migrations.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const checkScriptPath = path.join(repoRoot, "scripts", "check-supabase-migrations.mjs");

describe("GOZS-688 (E-3/E-4): Supabase CLI config, check de migraciones y documentación", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    for (const dir of tempDirs) {
      if (existsSync(dir)) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
    tempDirs.length = 0;
  });

  describe("AC 1: supabase/config.toml versionado", () => {
    it("GIVEN el repo WHEN existe supabase init THEN supabase/config.toml y supabase/.gitignore están presentes y sin secretos", () => {
      const configPath = path.join(repoRoot, "supabase", "config.toml");
      const gitignorePath = path.join(repoRoot, "supabase", ".gitignore");

      expect(existsSync(configPath)).toBe(true);
      expect(existsSync(gitignorePath)).toBe(true);

      const content = readFileSync(configPath, "utf8");
      expect(content).toContain('project_id = "gozster"');
      expect(content).toMatch(/\[db\.migrations\][\s\S]*enabled\s*=\s*true/);
      expect(content).toMatch(
        /\[db\.seed\][\s\S]*sql_paths\s*=\s*\["\.\/seed\.sql", "\.\/seed_gozs\.sql", "\.\/seed_local\.sql"\]/,
      );
      // GOZS-1884: el reset local nunca carga seeds con cuentas reales.
      const sqlPaths = content.match(/^sql_paths\s*=.*$/m)?.[0] ?? "";
      expect(sqlPaths).not.toBe("");
      expect(sqlPaths).not.toMatch(/seed_produccion|seed_tester/);
      expect(content).not.toMatch(/sbp_[a-zA-Z0-9]{10,}/);
    });
  });

  describe("AC 2: scripts/check-supabase-migrations.mjs (gate de paridad)", () => {
    it("interpreta el payload envolvente de Supabase CLI v3 (migrations / data.migrations) y tabla con backticks", () => {
      const sincronizado = parsearSalidaMigrationList(
        JSON.stringify({
          migrations: [{ local: "20261016000000", remote: "20261016000000", time: "2026-10-16 00:00:00" }],
          message: "Migrations listed",
          target: { type: "remote" },
        })
      );
      expect(sincronizado).toEqual([{ local: "20261016000000", remote: "20261016000000" }]);

      const pendiente = parsearSalidaMigrationList(
        JSON.stringify({
          migrations: [
            { local: "20261016000000", remote: "20261016000000" },
            { local: "20261121223500", remote: "" },
          ],
          message: "Migrations listed",
          target: {},
        })
      );
      expect(pendiente).toEqual([
        { local: "20261016000000", remote: "20261016000000" },
        { local: "20261121223500", remote: "" },
      ]);

      const stream = parsearSalidaMigrationList(
        JSON.stringify({ data: { migrations: [{ local: "20261016000000", remote: "" }] } })
      );
      expect(stream).toEqual([{ local: "20261016000000", remote: "" }]);

      const conBackticks = parsearSalidaMigrationList(
        ["`20261016000000` | `20261016000000` | 2026-10-16 00:00:00", "`20261121223500` | | 2026-11-21"].join("\n")
      );
      expect(conBackticks).toEqual([
        { local: "20261016000000", remote: "20261016000000" },
        { local: "20261121223500", remote: "" },
      ]);
    });

    it("interpreta salida JSON (array y NDJSON) y tabular de supabase migration list", () => {
      const desdeArray = parsearSalidaMigrationList(
        JSON.stringify([
          { local: "20261016000000", remote: "20261016000000" },
          { local: "20261016100000", remote: "" },
        ])
      );
      expect(desdeArray).toEqual([
        { local: "20261016000000", remote: "20261016000000" },
        { local: "20261016100000", remote: "" },
      ]);

      const desdeNdjson = parsearSalidaMigrationList(
        [
          '{"Local":"20261016000000","Remote":"20261016000000"}',
          '{"Local":"20261121223500","Remote":""}',
        ].join("\n")
      );
      expect(desdeNdjson).toEqual([
        { local: "20261016000000", remote: "20261016000000" },
        { local: "20261121223500", remote: "" },
      ]);

      const desdeTabla = parsearSalidaMigrationList(
        [
          "   Local          | Remote         | Time (UTC)",
          "  ----------------|----------------|---------------------",
          "   20261016000000 | 20261016000000 | 2026-10-16 00:00:00",
          "   20261121223500 |                | 2026-11-21 22:35:00",
        ].join("\n")
      );
      expect(desdeTabla).toEqual([
        { local: "20261016000000", remote: "20261016000000" },
        { local: "20261121223500", remote: "" },
      ]);
    });

    it("GIVEN todas las migraciones del repo aplicadas en destino WHEN corre el check THEN sale con 0", () => {
      const locales = listarVersionesLocales();
      expect(locales.length).toBeGreaterThan(0);

      const dir = mkdtempSync(path.join(tmpdir(), "gozs-mig-ok-"));
      tempDirs.push(dir);
      const inputFile = path.join(dir, "list.json");
      writeFileSync(
        inputFile,
        JSON.stringify(locales.map((m) => ({ local: m.version, remote: m.version }))),
        "utf8"
      );

      const stdout = execFileSync(process.execPath, [checkScriptPath, "--input-file", inputFile], {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: "pipe",
      });

      expect(stdout).toContain(`OK: ${locales.length}/${locales.length}`);
    });

    it("GIVEN migraciones del repo sin aplicar en destino WHEN corre el check THEN falla con código 1 y lista las pendientes", () => {
      const locales = listarVersionesLocales();
      const faltante = locales.at(-1);
      if (!faltante) throw new Error("Se esperaba al menos una migración local");

      const dir = mkdtempSync(path.join(tmpdir(), "gozs-mig-fail-"));
      tempDirs.push(dir);
      const inputFile = path.join(dir, "list.json");
      writeFileSync(
        inputFile,
        JSON.stringify(
          locales.map((m) => ({
            local: m.version,
            remote: m.version === faltante.version ? "" : m.version,
          }))
        ),
        "utf8"
      );

      let exitCode = 0;
      let stderr = "";
      try {
        execFileSync(process.execPath, [checkScriptPath, "--input-file", inputFile], {
          cwd: repoRoot,
          encoding: "utf8",
          stdio: "pipe",
        });
      } catch (err: unknown) {
        const execErr = err as { status?: number; stderr?: string };
        exitCode = execErr.status ?? 1;
        stderr = execErr.stderr ?? "";
      }

      expect(exitCode).toBe(1);
      expect(stderr).toContain("DEPLOY BLOQUEADO");
      expect(stderr).toContain(faltante.file);
      expect(stderr).toContain("supabase db push --remote");
    });

    it("incluye la guía X1 cuando 20261016100000 está pendiente y falla cerrado ante salida vacía", () => {
      const locales = [
        { version: "20261016000000", file: "20261016000000_initial_schema_rls.sql" },
        {
          version: X1_MIGRATION_VERSION,
          file: "20261016100000_multicoach_subscription_cloning.sql",
        },
      ];
      const resultado = evaluarParidadMigraciones({
        locales,
        registrosRemotos: [{ local: "20261016000000", remote: "20261016000000" }],
      });

      expect(resultado.ok).toBe(false);
      expect(resultado.pendientes).toHaveLength(1);
      const msg = formatearReporteError(resultado);
      expect(msg).toContain("Nota X1");
      expect(msg).toContain("ALTER TYPE public.estado_membresia ADD VALUE IF NOT EXISTS");

      expect(() =>
        ejecutarCheckMigraciones([], {
          obtenerSalida: () => "   ",
        })
      ).toThrow(/vacía/);
    });

    it("GIVEN el CLI de Supabase ausente WHEN corre el check THEN falla con código 1, explica cómo seguir y no filtra credenciales (GOZS-1634)", () => {
      const pathSinCli = mkdtempSync(path.join(tmpdir(), "gozs-mig-sin-cli-"));
      tempDirs.push(pathSinCli);

      const res = spawnSync(
        process.execPath,
        [
          checkScriptPath,
          "--remote=postgresql://usuario:clave-url@db.ejemplo.test:5432/postgres",
          "--password",
          "clave-argumento",
        ],
        {
          cwd: repoRoot,
          encoding: "utf8",
          env: { HARNESS_TELEMETRY: "0", NODE_ENV: "test", PATH: pathSinCli, SystemRoot: process.env.SystemRoot },
        }
      );
      const salida = `${res.stdout}${res.stderr}`;

      expect(res.status).toBe(1);
      expect(res.stderr).toContain("DEPLOY BLOQUEADO");
      expect(res.stderr).toContain("no se encontró el CLI de Supabase");
      expect(res.stderr).toContain("Instalalo");
      expect(res.stderr).toContain("PATH");
      expect(res.stderr).toContain("--input-file");
      expect(salida).not.toContain("OK:");
      expect(salida).not.toMatch(/clave-url|clave-argumento|postgresql:|db\.ejemplo\.test/);
    });

    it("GIVEN el CLI presente WHEN termina con otro error THEN conserva el mensaje y la salida del CLI (GOZS-1634)", () => {
      const pathConCli = mkdtempSync(path.join(tmpdir(), "gozs-mig-cli-falla-"));
      tempDirs.push(pathConCli);
      // Copia de Node como `supabase`: ejecutable real en cualquier SO que falla al no hallar el módulo `migration`.
      const cliFalso = path.join(pathConCli, process.platform === "win32" ? "supabase.exe" : "supabase");
      copyFileSync(process.execPath, cliFalso);

      const res = spawnSync(process.execPath, [checkScriptPath, "--remote=ref-prueba"], {
        cwd: repoRoot,
        encoding: "utf8",
        env: { HARNESS_TELEMETRY: "0", NODE_ENV: "test", PATH: pathConCli, SystemRoot: process.env.SystemRoot },
      });

      expect(res.status).toBe(1);
      expect(res.stderr).toContain("Command failed: supabase migration list");
      expect(res.stderr).toContain("Cannot find module");
      expect(res.stderr).not.toContain("no se encontró el CLI de Supabase");
    });
  });

  describe("AC 3: Documentación unificada (solo supabase db push o job de CI)", () => {
    it("README.md y docs/architecture/migraciones-supabase.md documentan supabase db push y runbook X1", () => {
      const readme = readFileSync(path.join(repoRoot, "README.md"), "utf8");
      const docPath = path.join(repoRoot, "docs", "architecture", "migraciones-supabase.md");
      expect(existsSync(docPath)).toBe(true);

      const doc = readFileSync(docPath, "utf8");
      expect(readme).toContain("supabase db push");
      expect(readme).toContain("docs/architecture/migraciones-supabase.md");
      expect(doc).toContain("supabase db push");
      expect(doc).toContain("Prohibido");
      expect(doc).toContain("20261016100000");
      expect(doc).toContain("ALTER TYPE public.estado_membresia ADD VALUE IF NOT EXISTS");
    });
  });

  describe("El error del CLI no expone credenciales", () => {
    /** Corre el check real contra un `supabase` falso: una copia de Node que ejecuta `migration.js` del cwd. */
    function correrConCliFalso(cuerpoCli: string, args: string[], env: Record<string, string> = {}) {
      const dir = mkdtempSync(path.join(tmpdir(), "gozs-mig-cli-"));
      tempDirs.push(dir);
      const cli = path.join(dir, process.platform === "win32" ? "supabase.exe" : "supabase");
      writeFileSync(cli, readFileSync(process.execPath), { mode: 0o755 });
      writeFileSync(path.join(dir, "migration.js"), cuerpoCli, "utf8");
      try {
        const stdout = execFileSync(process.execPath, [checkScriptPath, ...args], {
          cwd: dir,
          encoding: "utf8",
          stdio: "pipe",
          env: { HARNESS_TELEMETRY: "0", NODE_ENV: "test", PATH: dir, SystemRoot: process.env.SystemRoot, ...env },
        });
        return { status: 0, salida: stdout };
      } catch (err: unknown) {
        const e = err as { status: number | null; stdout: string; stderr: string };
        return { status: e.status, salida: `${e.stdout}${e.stderr}` };
      }
    }

    /** Mensaje del check cuando el CLI falla con `stderr`, sin levantar procesos. */
    function mensajeCon(stderr: string, argv: string[]) {
      try {
        ejecutarCheckMigraciones(argv, {
          obtenerSalida: () => {
            throw Object.assign(new Error(`Command failed: supabase ${argv.join(" ")}\n${stderr}`), {
              status: 1,
              stderr,
            });
          },
        });
      } catch (err: unknown) {
        expect((err as Error).cause).toBeUndefined();
        return (err as Error).message;
      }
      throw new Error("Se esperaba que el check fallara");
    }

    const url = "postgresql://usuario:cl%40ve%2Ffict%C3%ADcia@db.ejemplo.test:5432/postgres";

    it("GIVEN un CLI que falla y repite sus argumentos WHEN corre el check THEN sale con 1, conserva el motivo y oculta URL y contraseñas", () => {
      const { status, salida } = correrConCliFalso(
        `const url = process.argv.find((a) => a.startsWith("--remote=")).slice(9);
         console.error("args: " + process.argv.slice(2).join(" "));
         console.error("url decodificada: " + decodeURIComponent(url));
         console.error("entorno: " + process.env.SUPABASE_DB_PASSWORD);
         console.error("FATAL: password authentication failed (SQLSTATE 28P01)");
         process.exit(7);`,
        ["--remote", url, "--password", "otra-clave"],
        { SUPABASE_DB_PASSWORD: "clave-entorno" }
      );

      expect(status).toBe(1);
      expect(salida).toContain("DEPLOY BLOQUEADO");
      expect(salida).toContain("código 7");
      expect(salida).toContain("FATAL: password authentication failed (SQLSTATE 28P01)");
      expect(salida).not.toMatch(/cl%40ve|cl@ve|fict|otra-clave|clave-entorno|postgresql:|db\.ejemplo\.test/);
    });

    it("GIVEN un CLI que informa el motivo solo por stdout THEN lo conserva saneado", () => {
      const { status, salida } = correrConCliFalso(
        `console.log(JSON.stringify({ error: "sin red hacia " + process.argv.at(-1) })); process.exit(1);`,
        [`--remote=${url}`]
      );
      expect(status).toBe(1);
      expect(salida).toContain("sin red hacia");
      expect(salida).not.toMatch(/cl%40ve|postgresql:|db\.ejemplo\.test/);
    });

    it.each([
      ["codificada", "cl%40ve%2Ffict%C3%ADcia"],
      ["codificada en minúsculas", "cl%40ve%2ffict%c3%adcia"],
      ["decodificada", "cl@ve/fictícia"],
      ["codificada dos veces", "cl%2540ve%252Ffict%25C3%25ADcia"],
      ["escapada en JSON", "cl\\u0040ve\\/fict\\u00edcia"],
    ])("oculta la contraseña de la URL %s", (_forma, valor) => {
      const mensaje = mensajeCon(`dial error: clave=${valor}; host=db.ejemplo.test: timeout`, [`--remote=${url}`]);
      expect(mensaje).toContain("dial error: clave=[oculto]; host=db.ejemplo.test: timeout");
    });

    it("oculta la contraseña codificada que llegó en claro por --password", () => {
      const mensaje = mensajeCon('fallo con p%26%22%20x y p\\u0026\\" x', ["--remote=ref-prueba", "--password", 'p&" x']);
      expect(mensaje).toContain("fallo con [oculto] y [oculto]");
    });

    it("oculta contraseñas con cualquier símbolo ASCII, en claro y codificadas", () => {
      const simbolos = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => /\W|_/.test(c));
      for (const clave of [...simbolos.map((c) => `a${c}z`), `a${simbolos.join("")}z`]) {
        const mensaje = mensajeCon(`claro <${clave}> codificada <${encodeURIComponent(clave)}> fin`, [
          "--remote=ref-prueba",
          "--password",
          clave,
        ]);
        expect(mensaje).toContain("claro <[oculto]> codificada <[oculto]> fin");
      }
    });

    it("oculta la URL reescrita por el CLI con otro host y otros parámetros", () => {
      const mensaje = mensajeCon(
        'cannot parse "postgres://usuario:xxxxx@pooler.ejemplo.test/postgres?sslmode=require": timeout',
        [`--remote=${url}`]
      );
      expect(mensaje).toContain('cannot parse "[oculto]": timeout');
    });

    it.each([
      ["invalid URL escape", "postgresql://u:abc%zzfin@h.test/db", 'invalid URL escape "%zz"', /%zz|abc|fin/],
      ["invalid port", "postgresql://u:abc/fin@h.test/db", 'invalid port ":abc" after host', /abc|\/fin/],
    ])("oculta el fragmento de contraseña que cita «%s»", (motivo, remota, error, prohibido) => {
      const mensaje = mensajeCon(`parse "${remota}": ${error}`, [`--remote=${remota}`]);
      expect(mensaje).toContain(motivo);
      expect(mensaje).not.toMatch(prohibido);
    });

    it("conserva intacto el motivo cuando --remote es un ref de proyecto", () => {
      const motivo = "Access token not provided for ref-prueba. See https://supabase.com/docs";
      expect(mensajeCon(motivo, ["--remote", "ref-prueba"])).toContain(motivo);
    });
  });
});
