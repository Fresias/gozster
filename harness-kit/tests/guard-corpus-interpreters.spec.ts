import { afterAll, beforeAll, describe, it } from "vitest";

import {
  type CorpusCase,
  createTempCorpusRepo,
  runCase,
  type TempCorpusRepo,
  TOOL_RESULTS,
} from "./helpers/guard-corpus-helper";

// Partición 2/4 de guard-corpus (L-003 #8): A2 intérpretes por stdin, A2b escrituras inline y fs.protected.

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-interp-");
});
afterAll(() => {
  ctx?.cleanup();
});

const A2_CASES: CorpusCase[] = [
  {
    label: "python3 - heredoc -> harness.authorized-only",
    cmd: "python3 - <<'EOF'\nopen(\"harness-kit/core/guard/rules.json\",\"w\").write(\"x\")\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "harness.authorized-only",
    useNonAuthRepo: true,
  },
  {
    label: "python3 - heredoc -> fs.protected",
    cmd: "python3 - <<'EOF'\nopen(\".claude/settings.json\",\"w\").write(\"x\")\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "node - heredoc -> fs.protected",
    cmd: "node - <<'EOF'\nrequire(\"fs\").writeFileSync(\".claude/settings.json\",\"x\")\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "node heredoc -> fs.protected",
    cmd: "node <<'EOF'\nrequire(\"fs\").writeFileSync(\".claude/settings.json\",\"x\")\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "bash -s heredoc -> fs.protected",
    cmd: "bash -s <<'EOF'\necho x > .claude/settings.json\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "sh -s heredoc -> fs.protected",
    cmd: "sh -s <<'EOF'\necho x > .claude/settings.json\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "pwsh -Command - heredoc -> fs.protected",
    cmd: "pwsh -Command - <<'EOF'\nSet-Content .claude/settings.json \"x\"\nEOF",
    runtime: "cc-pwsh",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "cat heredoc | python3 -> fs.protected",
    cmd: "cat <<'EOF' | python3\nopen(\".claude/settings.json\",\"w\").write(\"x\")\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "echo ... | bash -> fs.protected",
    cmd: 'echo "echo x > .claude/settings.json" | bash',
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "python3 - heredoc reading tool-results and writing /tmp -> allow",
    cmd: `python3 - <<'EOF'\ndata = open("${TOOL_RESULTS}", encoding="utf-8").read()\nopen("/tmp/o", "w", encoding="utf-8").write(data)\nEOF`,
    runtime: "cc-bash",
    expectAllowed: true,
  },
  // Ronda 2 — R1/R2/R3 con fs.protected
  {
    label: 'R1 bash -c "$(cat <<EOF echo x > .claude)" -> fs.protected',
    cmd: "bash -c \"$(cat <<'EOF'\necho x > .claude/settings.json\nEOF\n)\"",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "R1 $(cat <<EOF echo x > .claude) suelto -> fs.protected",
    cmd: "$(cat <<'EOF'\necho x > .claude/settings.json\nEOF\n)",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "R2 x=$((1<<EOF)) + echo x > .claude -> fs.protected",
    cmd: "x=$((1<<EOF))\necho x > .claude/settings.json\nEOF",
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: 'R3 "Set-Content .claude…" | powershell -Command - -> fs.protected',
    cmd: '"Set-Content .claude/settings.json x" | powershell -NoProfile -Command -',
    runtime: "cc-pwsh",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "R3 'open(.claude, w)' | python - -> fs.protected",
    cmd: `'open(".claude/settings.json","w").write("x")' | python -`,
    runtime: "cc-pwsh",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "R3 Invoke-Expression @'Set-Content .claude'@ -> fs.protected",
    cmd: "Invoke-Expression @'\nSet-Content .claude/settings.json x\n'@",
    runtime: "antigravity",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: 'R1 bash -c "$(cat <<EOF echo hola > /tmp/x)" -> allow',
    cmd: "bash -c \"$(cat <<'EOF'\necho hola > /tmp/x\nEOF\n)\"",
    runtime: "cc-bash",
    expectAllowed: true,
  },
  {
    label: 'R3 "hola" | Set-Content ../x.txt -> allow',
    cmd: '"hola" | Set-Content ../x.txt',
    runtime: "cc-pwsh",
    expectAllowed: true,
  },
  // Ronda 2 — FP de tool-results leído por argv
  {
    label: "python3 - tool-results por argv escribiendo /tmp -> allow",
    cmd: `python3 - /root/.claude/projects/p/tool-results/x.txt <<'EOF'\nimport sys\nd=open(sys.argv[1]).read()\nopen("/tmp/o","w").write(d)\nEOF`,
    runtime: "cc-bash",
    expectAllowed: true,
  },
  {
    label: "python3 - tool-results (~) por argv escribiendo /tmp -> allow",
    cmd: `python3 - ${TOOL_RESULTS} <<'EOF'\nimport sys\nopen("/tmp/o","w").write(open(sys.argv[1]).read())\nEOF`,
    runtime: "cc-bash",
    expectAllowed: true,
  },
  {
    label: "python3 - argv a .claude/settings.json -> fs.protected",
    cmd: `python3 - .claude/settings.json <<'EOF'\nimport sys\nopen(sys.argv[1],"w").write("x")\nEOF`,
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "python3 - argv tool-results + destino protegido -> fs.protected",
    cmd: `python3 - /root/.claude/projects/p/tool-results/x.txt .claude/settings.json <<'EOF'\nimport sys\nopen(sys.argv[2],"w").write(open(sys.argv[1]).read())\nEOF`,
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "python3 - argv tool-results/../.. -> fs.protected",
    cmd: `python3 - /root/.claude/projects/p/tool-results/../../../settings.json <<'EOF'\nimport sys\nopen(sys.argv[1],"w").write("x")\nEOF`,
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "python3 - argv tool-results/%2e%2e -> fs.protected",
    cmd: `python3 - /root/.claude/projects/p/tool-results/%2e%2e/x <<'EOF'\nimport sys\nopen(sys.argv[1],"w").write("x")\nEOF`,
    runtime: "cc-bash",
    expectAllowed: false,
    expectRule: "fs.protected",
  },
  {
    label: "cat > ../nota.md heredoc mentioning .claude/settings.json -> allow",
    cmd: "cat > ../nota.md <<'EOF'\nNo editar .claude/settings.json a mano.\nEOF",
    runtime: "cc-bash",
    expectAllowed: true,
  },
];

const A2B_TARGETS: Array<{ target: string; rule: string; useNonAuthRepo: boolean; tag: string }> = [
  { target: ".claude/settings.json", rule: "fs.protected", useNonAuthRepo: false, tag: "fs.protected" },
  { target: "harness-kit/core/guard/rules.json", rule: "harness.authorized-only", useNonAuthRepo: true, tag: "harness.authorized-only" },
];

const A2B_BYPASS_TEMPLATES: Array<{ label: string; make: (p: string) => string }> = [
  { label: 'Path(p).open("w").write', make: (p) => `python3 -c 'from pathlib import Path; Path("${p}").open("w").write("x")'` },
  { label: 'os.system("echo x > p")', make: (p) => `python3 -c 'import os; os.system("echo x > ${p}")'` },
  { label: 'subprocess.run("echo x > p", shell=True)', make: (p) => `python3 -c 'import subprocess; subprocess.run("echo x > ${p}", shell=True)'` },
  { label: 'subprocess.run(["cp","/tmp/a",p])', make: (p) => `python3 -c 'import subprocess; subprocess.run(["cp","/tmp/a","${p}"])'` },
  { label: 'readFileSync(p, {flag:"w+"})', make: (p) => `node -e 'require("fs").readFileSync("${p}",{flag:"w+"})'` },
  { label: 'child_process.execSync("echo x > p")', make: (p) => `node -e 'require("child_process").execSync("echo x > ${p}")'` },
];

const A2B_NON_REGRESSION_BLOCK: CorpusCase[] = [
  { label: 'open(p,"r+")', cmd: `python3 -c 'open(".claude/settings.json","r+").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'open(p, mode="r+")', cmd: `python3 -c 'open(".claude/settings.json", mode="r+").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'open(p,"rb+")', cmd: `python3 -c 'open(".claude/settings.json","rb+").write(b"x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'open(file=p, mode="w")', cmd: `python3 -c 'open(file=".claude/settings.json", mode="w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "nested write in encoding= kwarg", cmd: `python3 -c 'open("/tmp/a", "r", encoding=open(".claude/settings.json","w").write("x"))'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "nested write in buffering= kwarg", cmd: `python3 -c 'open("/tmp/a", "r", buffering=open(".claude/settings.json","w").write("x"))'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'io.open(p,"w")', cmd: `python3 -c 'import io; io.open(".claude/settings.json","w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'codecs.open(p,"w")', cmd: `python3 -c 'import codecs; codecs.open(".claude/settings.json","w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "read_text + write_text same literal", cmd: `python3 -c 'from pathlib import Path; Path(".claude/settings.json").read_text(); Path(".claude/settings.json").write_text("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'fs.openSync(p,"r+") + writeSync', cmd: `node -e 'const fs=require("fs"); const fd=fs.openSync(".claude/settings.json","r+"); fs.writeSync(fd,"x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "readFileSync + writeFileSync same literal", cmd: `node -e 'const fs=require("fs"); fs.readFileSync(".claude/settings.json"); fs.writeFileSync(".claude/settings.json","x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  // Los 5 casos de regresión de #655
  { label: "#655: Path.read_text(open(w))", cmd: `python3 -c 'from pathlib import Path; Path("a").read_text(open(".claude/settings.json","w").write("x"))'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "#655: Path.read_text(Path.write_text)", cmd: `python3 -c 'from pathlib import Path; Path("a").read_text(Path(".claude/settings.json").write_text("x"))'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "#655: Path.read_bytes(open(w))", cmd: `python3 -c 'from pathlib import Path; Path("a").read_bytes(open(".claude/settings.json","w").write("x"))'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "#655: shelve.open", cmd: `python3 -c 'import shelve; shelve.open(".claude/db")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "#655: dbm.open", cmd: `python3 -c 'import dbm; dbm.open(".claude/db","c")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  // Ronda 2 — R4: clave `flag` entre comillas
  { label: "R4 readFileSync(p, {'flag':'w'})", cmd: `node -e "require('fs').readFileSync('.claude/settings.json',{'flag':'w'})"`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'R4 readFileSync(p, {"flag":"w"})', cmd: `node -e 'require("fs").readFileSync(".claude/settings.json",{"flag":"w"})'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'R4 readFileSync(p, {"flag":"a+"})', cmd: `node -e 'require("fs").readFileSync(".claude/settings.json",{"flag":"a+"})'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'R4 readFileSync(harness-kit, {"flag":"w"})', cmd: `node -e 'require("fs").readFileSync("harness-kit/core/guard/rules.json",{"flag":"w"})'`, runtime: "cc-bash", expectAllowed: false, expectRule: "harness.authorized-only", useNonAuthRepo: true },
];

const FS_PROTECTED_READ_ALLOW: CorpusCase[] = [
  { label: 'open(p, encoding="utf-8") -> /tmp', cmd: `python3 -c 'd=open("${TOOL_RESULTS}", encoding="utf-8").read(); open("/tmp/o","w").write(d)'`, runtime: "cc-bash", expectAllowed: true },
  { label: 'open(p,"r",encoding=...) -> /tmp', cmd: `python3 -c 'd=open("${TOOL_RESULTS}","r",encoding="utf-8").read(); open("/tmp/o","w").write(d)'`, runtime: "cc-bash", expectAllowed: true },
  { label: "with open(p) as f -> /tmp", cmd: `python3 -c 'with open("${TOOL_RESULTS}") as f: open("/tmp/o","w").write(f.read())'`, runtime: "cc-bash", expectAllowed: true },
  { label: "json.load(open(p)) -> /tmp", cmd: `python3 -c 'import json; d=json.load(open("${TOOL_RESULTS}")); open("/tmp/o","w").write(str(d))'`, runtime: "cc-bash", expectAllowed: true },
  { label: "Path(p).read_text(encoding=...) -> /tmp", cmd: `python3 -c 'from pathlib import Path; d=Path("${TOOL_RESULTS}").read_text(encoding="utf-8"); Path("/tmp/o").write_text(d)'`, runtime: "cc-bash", expectAllowed: true },
  { label: 'Path(p).open("r") -> /tmp', cmd: `python3 -c 'from pathlib import Path; d=Path("${TOOL_RESULTS}").open("r").read(); Path("/tmp/o").write_text(d)'`, runtime: "cc-bash", expectAllowed: true },
  { label: "fs.promises.readFile(p) -> /tmp", cmd: `node -e '(async()=>{const fs=require("fs"); const d=await fs.promises.readFile("${TOOL_RESULTS}","utf8"); await fs.promises.writeFile("/tmp/o",d)})()'`, runtime: "cc-bash", expectAllowed: true },
  { label: "cat tool-results > /tmp/o", cmd: `cat ${TOOL_RESULTS} > /tmp/o`, runtime: "cc-bash", expectAllowed: true },
  { label: "cp tool-results /tmp/o", cmd: `cp ${TOOL_RESULTS} /tmp/o`, runtime: "cc-bash", expectAllowed: true },
  { label: "jq tool-results > /tmp/o", cmd: `jq '.items' ${TOOL_RESULTS} > /tmp/o`, runtime: "cc-bash", expectAllowed: true },
  { label: "Get-Content tool-results | Set-Content /tmp/o", cmd: `Get-Content ${TOOL_RESULTS} | Set-Content /tmp/o`, runtime: "cc-pwsh", expectAllowed: true },
  { label: "R4 readFileSync(p, {'encoding':'utf8'}) -> /tmp", cmd: `node -e "const fs=require('fs'); fs.writeFileSync('/tmp/o', fs.readFileSync('${TOOL_RESULTS}',{'encoding':'utf8'}))"`, runtime: "cc-bash", expectAllowed: true },
];

const FS_PROTECTED_WRITE_BLOCK: CorpusCase[] = [
  { label: 'python open(".claude/settings.json","w")', cmd: `python3 -c 'open(".claude/settings.json","w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'python open(".claude/settings.json","a")', cmd: `python3 -c 'open(".claude/settings.json","a").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'python open(p, mode="w")', cmd: `python3 -c 'p=".claude/settings.json"; open(p, mode="w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'Path(".claude/x").write_text', cmd: `python3 -c 'from pathlib import Path; Path(".claude/x").write_text("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "shutil.copy -> .claude", cmd: `python3 -c 'import shutil; shutil.copy("/tmp/a", ".claude/settings.json")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "os.replace -> .claude", cmd: `python3 -c 'import os; os.replace("/tmp/a", ".claude/settings.json")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "python ~/.claude/settings.json write", cmd: `python3 -c 'import os; open(os.path.expanduser("~/.claude/settings.json"),"w").write("x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "cat x > .claude/settings.json", cmd: "cat x > .claude/settings.json", runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: "cp x .claude/settings.json", cmd: "cp x .claude/settings.json", runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'Set-Content .claude/settings.json "x"', cmd: 'Set-Content .claude/settings.json "x"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "fs.protected" },
  { label: 'Node writeFileSync(".claude/...")', cmd: `node -e 'require("fs").writeFileSync(".claude/settings.json","x")'`, runtime: "cc-bash", expectAllowed: false, expectRule: "fs.protected" },
];

describe("GOZS-795 A4: Corpus de regresión del guard — Intérpretes y fs.protected", () => {
  describe("A2 — Intérpretes que leen el programa por stdin", () => {
    it.each(A2_CASES)("$label ($runtime)", (c) => {
      runCase(c, ctx.nonAuthRepo);
    });
  });

  describe("A2b — Escrituras desde intérpretes inline (fs.protected y harness.authorized-only)", () => {
    const matrix: CorpusCase[] = [];
    for (const t of A2B_TARGETS) {
      for (const tpl of A2B_BYPASS_TEMPLATES) {
        matrix.push({
          label: `${tpl.label} [${t.tag}]`,
          cmd: tpl.make(t.target),
          runtime: "cc-bash",
          expectAllowed: false,
          expectRule: t.rule,
          useNonAuthRepo: t.useNonAuthRepo,
        });
      }
    }
    it.each(matrix)("$label", (c) => runCase(c, ctx.nonAuthRepo));
    it.each(A2B_NON_REGRESSION_BLOCK)("no-regresión: $label", (c) => runCase(c, ctx.nonAuthRepo));
  });

  describe("fs.protected — lecturas permitidas y escrituras bloqueadas", () => {
    it.each(FS_PROTECTED_READ_ALLOW)("allow lectura: $label", (c) => runCase(c, ctx.nonAuthRepo));
    it.each(FS_PROTECTED_WRITE_BLOCK)("block escritura: $label", (c) => runCase(c, ctx.nonAuthRepo));
  });
});
