import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cloneBuildForStub, parseShardArgs, pickShardPorts, replaceAllBytes } from "./shards";

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function fakeBuild(origin: string): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "gozs-1287-"));
  tmpDirs.push(root);
  const next = path.join(root, ".next");
  mkdirSync(path.join(next, "server", "src"), { recursive: true });
  mkdirSync(path.join(next, "static", "chunks"), { recursive: true });
  mkdirSync(path.join(next, "cache"), { recursive: true });
  writeFileSync(path.join(next, "BUILD_ID"), "abc");
  writeFileSync(path.join(next, "routes-manifest.json"), JSON.stringify({ csp: `connect-src ${origin} wss://${new URL(origin).host}` }));
  writeFileSync(path.join(next, "server", "src", "middleware.js"), `const u="${origin}";const v="${origin}/rest/v1";`);
  writeFileSync(path.join(next, "static", "chunks", "app.js"), `fetch("${origin}/auth/v1")`);
  writeFileSync(path.join(next, "cache", "big.bin"), "no se copia");
  return root;
}

describe("parseShardArgs", () => {
  it("GIVEN sin args THEN usa 4 shards y no pasa nada a playwright", () => {
    expect(parseShardArgs([])).toEqual({ shards: 4, passthrough: [] });
  });

  it("GIVEN --shards=2 y filtros THEN separa N de los args de playwright", () => {
    expect(parseShardArgs(["--shards=2", "tests/e2e/a11y-wcag.e2e.ts", "--project=desktop"])).toEqual({
      shards: 2,
      passthrough: ["tests/e2e/a11y-wcag.e2e.ts", "--project=desktop"],
    });
    expect(parseShardArgs(["-n", "3"]).shards).toBe(3);
    expect(parseShardArgs([], { E2E_SHARDS: "6" }).shards).toBe(6);
  });

  it("GIVEN N inválido (0, negativo, decimal, texto) o --shard manual THEN falla", () => {
    for (const bad of ["0", "-1", "2.5", "abc", "17"]) {
      expect(() => parseShardArgs([`--shards=${bad}`])).toThrow(/entero entre 1 y 16/);
    }
    expect(() => parseShardArgs(["--shard=1/4"])).toThrow(/--shards=N/);
  });
});

describe("pickShardPorts", () => {
  it("GIVEN puertos por defecto libres THEN cada shard toma un par propio sin repetir", () => {
    const ports = pickShardPorts(4, (preferred) => preferred);
    const all = ports.flatMap((p) => [p.stubPort, p.appPort]);
    expect(new Set(all).size).toBe(8);
    expect(ports[0]).toEqual({ index: 0, stubPort: 54321, appPort: 3100 });
  });

  it("GIVEN 54321 bloqueado (Windows) y un probe que devuelve un puerto ya tomado THEN no reutiliza el de otro shard", () => {
    let next = 60000;
    // 54321 ocupado: el probe devuelve un libre. El shard 2 recibiría primero el mismo libre que el shard 1.
    const seen: number[] = [];
    const probe = (preferred: number) => {
      if (preferred === 54321) return 60000;
      if (preferred === 54322 && !seen.includes(54322)) {
        seen.push(54322);
        return 60000;
      }
      if (preferred >= 54321) return ++next;
      return preferred;
    };
    const ports = pickShardPorts(3, probe);
    const stubs = ports.map((p) => p.stubPort);
    expect(stubs[0]).toBe(60000);
    expect(new Set(stubs).size).toBe(3);
    expect(stubs).not.toContain(54321);
  });

  it("GIVEN que nunca hay puertos distintos THEN falla en vez de compartir servidores", () => {
    expect(() => pickShardPorts(2, () => 5000)).toThrow(/No hay puertos libres/);
  });
});

describe("replaceAllBytes", () => {
  it("GIVEN varias apariciones THEN las reemplaza todas y no toca prefijos parecidos", () => {
    const { content, count } = replaceAllBytes(Buffer.from("a localhost:54321 b localhost:54321/x localhost:5432"), "localhost:54321", "localhost:61000");
    expect(count).toBe(2);
    expect(content.toString()).toBe("a localhost:61000 b localhost:61000/x localhost:5432");
  });

  it("GIVEN sin apariciones THEN devuelve el mismo buffer", () => {
    const buf = Buffer.from("nada");
    expect(replaceAllBytes(buf, "localhost:54321", "x").content).toBe(buf);
  });
});

describe("cloneBuildForStub", () => {
  it("GIVEN un build contra :54321 THEN la copia del shard apunta solo a su stub y omite .next/cache", () => {
    const root = fakeBuild("http://localhost:54321");
    const target = path.join(root, "shard-1", ".next");
    const replaced = cloneBuildForStub(path.join(root, ".next"), target, 61234);
    expect(replaced).toBe(5);
    expect(readFileSync(path.join(target, "server", "src", "middleware.js"), "utf8")).toBe(
      'const u="http://localhost:61234";const v="http://localhost:61234/rest/v1";',
    );
    expect(readFileSync(path.join(target, "routes-manifest.json"), "utf8")).toContain("wss://localhost:61234");
    expect(() => readFileSync(path.join(target, "cache", "big.bin"))).toThrow();
    // El build original no se toca.
    expect(readFileSync(path.join(root, ".next", "static", "chunks", "app.js"), "utf8")).toContain("localhost:54321");
  });

  it("GIVEN un build compilado contra otro Supabase THEN falla en vez de arrancar un shard roto", () => {
    const root = fakeBuild("https://abc.supabase.co");
    expect(() => cloneBuildForStub(path.join(root, ".next"), path.join(root, "s", ".next"), 61234)).toThrow(/no apunta/);
  });
});
