/**
 * heredoc.mjs
 * Pure, dependency-free parser for shell heredocs, PowerShell here-strings, and
 * stdin-fed interpreter pipelines (`python3 - <<EOF`, `node <<EOF`, `bash -s <<EOF`,
 * `cat <<EOF | python3`, `echo "..." | bash`, `pwsh -Command -`, etc.).
 * Shared by guard-core.mjs (A1/A2) and telemetry.mjs (B2) without circular imports.
 */

const SIMPLE_WRAPPERS = new Set([
  "env",
  "sudo",
  "command",
  "builtin",
  "nohup",
  "time",
  "exec",
  "&",
  "if",
  "then",
  "elif",
  "else",
  "do",
  "while",
  "until",
  "!",
]);

const TIMEOUT_VALUE_FLAGS = new Set(["-k", "--kill-after", "-s", "--signal"]);
const XARGS_VALUE_FLAGS = new Set([
  "-i",
  "-l",
  "-n",
  "-p",
  "-s",
  "-d",
  "-e",
  "-a",
  "--replace",
  "--max-lines",
  "--max-args",
  "--max-procs",
  "--max-chars",
  "--delimiter",
  "--eof",
  "--arg-file",
]);
const STDBUF_VALUE_FLAGS = new Set(["-i", "-o", "-e", "--input", "--output", "--error"]);

/** Tokenize a single shell segment respecting single/double quotes and escapes. */
export function tokenizeSegment(seg) {
  const tokens = [];
  let cur = "";
  let inToken = false;
  let quote = null;
  const s = String(seg || "").trim().replace(/^\(+/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < s.length && (s[i + 1] === '"' || s[i + 1] === "\\" || s[i + 1] === "$" || s[i + 1] === "`")) {
        cur += s[++i];
        continue;
      }
      if (ch === '"') quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === "\\" && i + 1 < s.length && /[\s"'\\;|&<>()$`]/.test(s[i + 1])) {
      cur += s[++i];
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = "";
        inToken = false;
      }
      continue;
    }
    cur += ch;
    inToken = true;
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

/**
 * Strip common command wrappers (`env`, `timeout`, `xargs`, `nice`, `stdbuf`, `npx`, `npm exec`,
 * `sudo`, `command`, `nohup`, `time`, `exec`, `&`, `KEY=val`, `$var =`, redirections)
 * and return the index of the wrapped command token.
 */
export function skipCommandWrappers(tokens) {
  let idx = 0;
  let guard = 0;
  while (idx < tokens.length && guard++ < 32) {
    const t = tokens[idx];
    const lower = t.toLowerCase();
    const base = lower.split(/[/\\]/).pop().replace(/\.exe$/i, "");

    if (SIMPLE_WRAPPERS.has(base)) {
      idx++;
      if (base === "env" || base === "sudo" || base === "command") {
        while (idx < tokens.length && tokens[idx].startsWith("-")) {
          if (base === "env" && (tokens[idx] === "-u" || tokens[idx] === "--unset" || tokens[idx] === "-C" || tokens[idx] === "--chdir")) {
            idx += 2;
          } else if (base === "sudo" && (tokens[idx] === "-u" || tokens[idx] === "-g" || tokens[idx] === "-C")) {
            idx += 2;
          } else {
            idx++;
          }
        }
      }
      continue;
    }

    if (base === "timeout") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const flag = tokens[idx].toLowerCase();
        if (flag === "--") {
          idx++;
          break;
        }
        if (TIMEOUT_VALUE_FLAGS.has(flag)) idx += 2;
        else idx++;
      }
      // Skip duration positional argument (e.g., 60, 30s, 2m, 1.5h)
      if (idx < tokens.length && /^\d+(?:\.\d+)?[smhd]?$/i.test(tokens[idx])) idx++;
      continue;
    }

    if (base === "nice") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const flag = tokens[idx].toLowerCase();
        if (flag === "--") {
          idx++;
          break;
        }
        if (flag === "-n" || flag === "--adjustment") idx += 2;
        else idx++;
      }
      continue;
    }

    if (base === "stdbuf") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const flag = tokens[idx].toLowerCase();
        if (flag === "--") {
          idx++;
          break;
        }
        if (STDBUF_VALUE_FLAGS.has(flag)) idx += 2;
        else idx++;
      }
      continue;
    }

    if (base === "xargs") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const flag = tokens[idx].toLowerCase();
        if (flag === "--") {
          idx++;
          break;
        }
        if (XARGS_VALUE_FLAGS.has(flag)) idx += 2;
        else idx++;
      }
      continue;
    }

    if (base === "npx" || base === "bunx" || base === "pnpx") {
      idx++;
      while (idx < tokens.length && tokens[idx].startsWith("-")) {
        const flag = tokens[idx].toLowerCase();
        if (flag === "--") {
          idx++;
          break;
        }
        if (flag === "-p" || flag === "--package" || flag === "--cache" || flag === "--userconfig") idx += 2;
        else idx++;
      }
      continue;
    }

    if (base === "npm" && idx + 1 < tokens.length) {
      let j = idx + 1;
      while (j < tokens.length && tokens[j].startsWith("-")) j++;
      const sub = (tokens[j] || "").toLowerCase();
      if (sub === "exec" || sub === "x") {
        idx = j + 1;
        while (idx < tokens.length && tokens[idx].startsWith("-")) {
          const flag = tokens[idx].toLowerCase();
          if (flag === "--") {
            idx++;
            break;
          }
          if (flag === "-p" || flag === "--package" || flag === "-w" || flag === "--workspace") idx += 2;
          else idx++;
        }
        continue;
      }
    }

    if (/^[A-Za-z_]\w*=/.test(t)) {
      idx++;
      continue;
    }
    if (/^\$[A-Za-z_][\w:]*$/.test(t) && tokens[idx + 1] === "=") {
      idx += 2;
      continue;
    }
    if (/^\d*[<>]/.test(t)) {
      idx += /^\d*[<>]+$/.test(t) ? 2 : 1;
      continue;
    }
    break;
  }
  return idx;
}

/**
 * Determine whether a shell segment is an interpreter that reads code from stdin
 * (e.g. `python3`, `python3 -`, `node`, `node -`, `bash`, `bash -s`, `sh -s`,
 * `pwsh -Command -`, `iex`, `Invoke-Expression`). Returns interpreter kind or null.
 */
/** Opciones cuyo valor va en el token siguiente (no es el script). */
const STDIN_OPTS_WITH_VALUE = {
  python: new Set(["-W", "-X", "--check-hash-based-pycs"]),
  node: new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "-C", "--conditions", "--input-type"]),
  shell: new Set(["-o", "-O"]),
  ruby: new Set(["-I", "-r"]),
  perl: new Set(["-I"]),
};

export function classifyStdinInterpreter(seg) {
  const cleaned = String(seg || "").replace(/<<-?\s*(?:["']?[A-Za-z_]\w*["']?|\\[A-Za-z_]\w*)/g, " ");
  const tokens = tokenizeSegment(cleaned);
  const idx = skipCommandWrappers(tokens);
  if (idx >= tokens.length) return null;

  const bin = tokens[idx].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
  const rest = tokens.slice(idx + 1);

  if (bin === "iex" || bin === "invoke-expression") return "pwsh";

  let kind = null;
  if (/^(ba|z|da)?sh$/.test(bin)) kind = "shell";
  else if (/^python(\d+(\.\d+)*)?$/.test(bin) || bin === "py") kind = "python";
  else if (/^(node(js)?|bun)$/.test(bin)) kind = "node";
  else if (bin === "perl") kind = "perl";
  else if (bin === "ruby") kind = "ruby";
  else if (bin === "pwsh" || bin === "powershell") kind = "pwsh";
  if (!kind) return null;

  if (kind === "pwsh") {
    // `pwsh -Command -`, `pwsh -c -`, `pwsh -`, or bare `pwsh` with no -File/-Command script
    for (let j = 0; j < rest.length; j++) {
      const t = rest[j];
      if (/^-(?:c|command)$/i.test(t)) {
        return rest[j + 1] === "-" ? "pwsh" : null;
      }
      if (/^-(?:f|file|e|ec|encodedcommand)$/i.test(t)) return null;
      if (t === "-") return "pwsh";
    }
    const positionals = rest.filter((t) => !t.startsWith("-") && !/^\d*[<>]/.test(t));
    return positionals.length === 0 ? "pwsh" : null;
  }

  // If inline `-c`/`-e` code is already provided, stdin is data, not the script.
  for (let j = 0; j < rest.length; j++) {
    const t = rest[j];
    if (t === "--") break;
    if (kind === "shell") {
      if (/^-[a-zA-Z]*c$/.test(t)) return null;
      if (/^-[a-zA-Z]*s[a-zA-Z]*$/.test(t)) return "shell";
    } else if (kind === "python") {
      if (/^-[a-zA-Z]*c/.test(t) || t === "-m") return null;
    } else if (kind === "node") {
      if (/^-(?:e|p|pe|ep)$/.test(t) || t === "--eval" || t === "--print" || t.startsWith("--eval=") || t.startsWith("--print=")) {
        return null;
      }
    } else if (kind === "perl" || kind === "ruby") {
      if (/^-[a-zA-Z]*[eE]/.test(t)) return null;
    }
  }

  // Filter out flags and redirections to find the first script operand (if any).
  const positionals = [];
  for (let j = 0; j < rest.length; j++) {
    const t = rest[j];
    if (/^\d*[<>]+$/.test(t)) {
      j++;
      continue;
    }
    if (/^\d*[<>]/.test(t)) continue;
    if (t === "-") {
      positionals.push("-");
      break;
    }
    if (t.startsWith("-")) {
      if (STDIN_OPTS_WITH_VALUE[kind]?.has(t)) j++; // el valor separado no es el script
      continue;
    }
    positionals.push(t);
    break;
  }

  if (positionals.length === 0 || positionals[0] === "-") return kind;
  return null;
}

/** Split a single line/command into pipeline segments (`|` outside quotes, ignoring `||`). */
function splitPipesInClause(clause) {
  if (!clause.includes("|")) return [clause];
  const parts = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < clause.length; i++) {
    const ch = clause[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < clause.length) {
        cur += ch + clause[++i];
        continue;
      }
      if (ch === '"') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < clause.length) {
      cur += ch + clause[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "|") {
      if (clause[i + 1] === "|") {
        cur += "||";
        i++;
        continue;
      }
      parts.push(cur);
      cur = "";
      if (clause[i + 1] === "&") i++;
      continue;
    }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

/** Split a line into top-level `;` / `&&` / `||` clauses (keeping pipes inside each clause). */
function splitClausesOnLine(line) {
  if (!line.includes(";") && !line.includes("&&") && !line.includes("||")) return [line];
  const clauses = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < line.length) {
        cur += ch + line[++i];
        continue;
      }
      if (ch === '"') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < line.length) {
      cur += ch + line[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ";" || (ch === "&" && line[i + 1] === "&") || (ch === "|" && line[i + 1] === "|")) {
      clauses.push(cur);
      cur = "";
      if (ch !== ";") i++;
      continue;
    }
    cur += ch;
  }
  clauses.push(cur);
  return clauses;
}

const HEREDOC_OPEN_RE = /<<-?\s*(?:(["'])([A-Za-z_]\w*)\1|\\?([A-Za-z_]\w*))/y;

/** `‹heredoc: N líneas›` placeholder (singular for one line). */
export function heredocLabel(n) {
  return `‹heredoc: ${n} ${n === 1 ? "línea" : "líneas"}›`;
}

/**
 * Split a header line once into clauses and pipe segments with their offsets, so every `<<` on the
 * line is classified without re-tokenizing the line (linear in the number of `<<`).
 */
function buildHeaderLineIndex(headerLine) {
  const clauses = [];
  let pos = 0;
  for (const c of splitClausesOnLine(headerLine)) {
    const start = headerLine.indexOf(c, pos);
    const end = start + c.length;
    const parts = [];
    let ppos = 0;
    for (const p of splitPipesInClause(c)) {
      const ps = c.indexOf(p, ppos);
      parts.push({ text: p, start: start + ps, end: start + ps + p.length, kind: undefined });
      ppos = ps + p.length;
    }
    clauses.push({ start, end, parts });
    pos = end;
  }
  return clauses;
}

function cachedStdinKind(part) {
  if (part.kind === undefined) part.kind = classifyStdinInterpreter(part.text);
  return part.kind;
}

/**
 * Given a header line index and the character offset where `<<DELIM` starts, determine whether
 * that heredoc feeds an interpreter directly (`python3 - <<EOF`, `bash <<EOF`) or via pipe
 * (`cat <<EOF | python3`, `cat <<EOF | sh`). Returns interpreter kind or null (data heredoc).
 */
function classifyHeredocConsumer(lineIndex, heredocOffset) {
  // Binary search over sorted clause intervals (O(log N) instead of linear O(N) scan).
  let lo = 0;
  let hi = lineIndex.length - 1;
  let clause = lineIndex[0];
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const c = lineIndex[mid];
    if (heredocOffset < c.start) hi = mid - 1;
    else if (heredocOffset > c.end) lo = mid + 1;
    else {
      clause = c;
      break;
    }
  }
  if (!clause || clause.parts.length === 0) return null;
  let segIdx = clause.parts.findIndex((p) => heredocOffset >= p.start && heredocOffset < p.end);
  if (segIdx < 0) segIdx = 0;

  const directKind = cachedStdinKind(clause.parts[segIdx]);
  if (directKind) return directKind;

  // Piped to an interpreter (`cat <<EOF | python3`, `cat <<EOF | bash`)
  if (clause.parts.length > segIdx + 1) {
    const nextKind = cachedStdinKind(clause.parts[segIdx + 1]);
    if (nextKind) return nextKind;
  }

  return null;
}

/**
 * Index just past an arithmetic expansion/command (`$((…))` or `((…))`) starting at `i`, or -1 when
 * `line[i]` does not open one. `<<` inside it is a shift operator, never a heredoc (R2).
 */
function skipArithmetic(line, i) {
  let j;
  if (line[i] === "$" && line[i + 1] === "(" && line[i + 2] === "(") j = i + 3;
  else if (line[i] === "(" && line[i + 1] === "(" && (i === 0 || /[\s;&|(!]/.test(line[i - 1]))) j = i + 2;
  else return -1;
  let depth = 2;
  for (; j < line.length; j++) {
    if (line[j] === "(") depth++;
    else if (line[j] === ")" && --depth === 0) return j + 1;
  }
  return line.length;
}

/**
 * Kind of interpreter that receives a PowerShell here-string opened at the end of `prefix` as its
 * code argument (`iex @'`, `Invoke-Expression @'`, `pwsh -Command @'`, `bash -c @'`, `python -c @'`,
 * `node -e @'`, `cmd /c @'`), or null when the here-string is data.
 */
function classifyHereStringArgConsumer(prefix) {
  const clauses = splitClausesOnLine(prefix);
  const parts = splitPipesInClause(clauses[clauses.length - 1] || "");
  const tokens = tokenizeSegment(parts[parts.length - 1] || "");
  const idx = skipCommandWrappers(tokens);
  if (idx >= tokens.length) return null;
  const bin = tokens[idx].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
  const last = tokens[tokens.length - 1];
  if (bin === "iex" || bin === "invoke-expression") return "pwsh";
  if (tokens.length - 1 === idx) return null;
  if (bin === "cmd" && /^\/[ck]$/i.test(last)) return "shell";
  if ((bin === "pwsh" || bin === "powershell") && /^-(?:c|command)$/i.test(last)) return "pwsh";
  if (/^(ba|z|da)?sh$/.test(bin) && /^-[a-zA-Z]*c$/.test(last)) return "shell";
  if ((/^python(\d+(\.\d+)*)?$/.test(bin) || bin === "py") && /^-[a-zA-Z]*c$/.test(last)) return "python";
  if (/^(node(js)?|bun)$/.test(bin) && /^(?:-e|-p|--eval|--print)$/.test(last)) return "node";
  if (bin === "perl" && /^-[a-zA-Z]*[eE]$/.test(last)) return "perl";
  if (bin === "ruby" && /^-[a-zA-Z]*e$/.test(last)) return "ruby";
  return null;
}

function escapeForDoubleQuotes(s) {
  return s.replace(/[\\"$`]/g, (c) => `\\${c}`);
}

/**
 * R1: inline `$(cat <<DELIM … DELIM)` command substitutions with their heredoc body, so the body is
 * evaluated where the substitution is used: as the program of `bash -c "$(…)"` / `sh -c` / `eval`,
 * or as a command when the substitution stands in command position. Inside double quotes the body
 * stays a double-quoted literal (e.g. `git commit -m "$(cat <<'EOF' … EOF)"` is still data).
 */
export function inlineHeredocSubstitutions(cmd) {
  const s = String(cmd || "");
  if (!s.includes("$(") || !s.includes("<<")) return s;
  const headRe = /^\s*cat\s*<<(-?)\s*(?:(["'])([A-Za-z_]\w*)\2|\\?([A-Za-z_]\w*))[ \t]*\r?\n/;
  let out = "";
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      out += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < s.length) {
      out += ch + s[++i];
      continue;
    }
    if (quote === '"' && ch === '"') {
      quote = null;
      out += ch;
      continue;
    }
    if (!quote && (ch === "'" || ch === '"')) {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "$" && s[i + 1] === "(" && s[i + 2] !== "(") {
      const rest = s.slice(i + 2);
      const m = rest.match(headRe);
      if (m) {
        const delim = m[3] || m[4];
        const lines = rest.slice(m[0].length).split("\n");
        const body = [];
        let consumed = m[0].length;
        let closed = false;
        for (const raw of lines) {
          consumed += raw.length + 1;
          const line = raw.replace(/\r$/, "");
          if ((m[1] ? line.replace(/^\t+/, "") : line).trim() === delim) {
            closed = true;
            break;
          }
          body.push(line);
        }
        const after = closed ? rest.slice(consumed - 1).match(/^\n?\s*\)/) : null;
        if (after) {
          const escaped = escapeForDoubleQuotes(body.join("\n"));
          if (quote === '"') out += escaped;
          else if (/(^|[;&|(\n{]|\b(?:then|do|else))\s*$/.test(out)) out += `eval "${escaped}"`;
          else out += `"${escaped}"`;
          i = i + 2 + consumed - 1 + after[0].length - 1;
          continue;
        }
      }
    }
    out += ch;
  }
  return out;
}

/**
 * Parse shell heredocs and PowerShell here-strings line by line.
 * Returns:
 * - `records`: array of `{ kind, isInterpreter, quoted, delim, body, lineCount, closed, isPsHereString }`
 *   (`quoted`: closed shell heredoc whose delimiter is quoted, `<<'EOF'` / `<<"EOF"` — its body is never expanded)
 * - `strippedAll`: command with ALL heredoc/here-string bodies removed
 * - `compactedData`: command with DATA heredoc/here-string bodies replaced by `‹heredoc: N líneas›`
 *   and INTERPRETER heredoc bodies preserved
 */
export function parseHeredocs(cmd, opts = {}) {
  const text = String(cmd || "");
  if (!text.includes("<<") && !text.includes("@'") && !text.includes('@"')) {
    return { records: [], strippedAll: text, compactedData: text };
  }
  const lines = text.split(/\r?\n/);
  const records = [];
  const strippedAllLines = [];
  const compactedLines = [];

  const pending = []; // { delim, kind, isInterpreter, bodyLines }
  let pendingHead = 0; // O(1) FIFO queue cursor (avoids O(N^2) Array.shift on large heredoc batches)
  let psHere = null; // { quote, bodyLines, argKind, assignVar }
  let carryQuote = null; // comilla abierta que continua en la linea siguiente
  const pendingNeutralizedQuotes = new Set(); // comillas de @'/@" neutralizadas junto a heredoc pendiente

  for (const line of lines) {
    if (psHere !== null) {
      const closeRe = new RegExp(`^${psHere.quote}@(.*)$`);
      const cm = line.match(closeRe);
      if (cm) {
        const trailing = cm[1] || "";
        let kind = null;
        const firstClause = splitClausesOnLine(trailing)[0] || "";
        const pipeParts = splitPipesInClause(firstClause);
        if (psHere.argKind) {
          kind = psHere.argKind;
        } else if (pipeParts.length > 1) {
          kind = classifyStdinInterpreter(pipeParts[1]);
        }
        const isInterpreter = kind !== null;
        const body = psHere.bodyLines.join("\n");
        const lineCount = psHere.bodyLines.length;
        const rec = { kind, isInterpreter, delim: `${psHere.quote}@`, body, lineCount, closed: true, isPsHereString: true };
        if (psHere.assignVar) rec.assignVar = psHere.assignVar;
        records.push(rec);
        if (isInterpreter) {
          compactedLines.push(...psHere.bodyLines, line);
        } else {
          compactedLines.push(heredocLabel(lineCount), line);
        }
        if (trailing.trim()) strippedAllLines.push(trailing.trim());
        psHere = null;
      } else {
        psHere.bodyLines.push(line);
      }
      continue;
    }

    if (pendingHead < pending.length) {
      const cur = pending[pendingHead];
      if (line.trim() === cur.delim) {
        pendingHead++;
        const body = cur.bodyLines.join("\n");
        const lineCount = cur.bodyLines.length;
        records.push({
          kind: cur.kind,
          isInterpreter: cur.isInterpreter,
          quoted: cur.quoted,
          delim: cur.delim,
          body,
          lineCount,
          closed: true,
          isPsHereString: false,
        });
        if (cur.isInterpreter) {
          compactedLines.push(...cur.bodyLines, line);
        } else {
          compactedLines.push(heredocLabel(lineCount), line);
        }
      } else {
        cur.bodyLines.push(line);
      }
      continue;
    }

    // Si una línea previa combinó un heredoc pendiente con `@'`/`@"` neutralizado, un `'@`/`"@`
    // solitario al inicio de una línea posterior no puede dejar una comilla abierta en strippedAll.
    let effectiveLine = line;
    if (pendingNeutralizedQuotes.size > 0) {
      const lead = effectiveLine.match(/^(['"])@(.*)$/);
      if (lead && pendingNeutralizedQuotes.has(lead[1])) {
        pendingNeutralizedQuotes.delete(lead[1]);
        effectiveLine = `''${lead[2]}`;
      }
    }

    // Scan header line outside quotes for `<<[-]?['"]?WORD['"]?` (not `<<<`) or trailing `@'` / `@"`
    // El estado de comillas sobrevive entre lineas: un `<<` dentro de un string
    // multilinea abierto antes no es un heredoc (GOZS-804).
    let quote = opts.noCarry ? null : carryQuote;
    let lineIndex = null;
    let psOpen = null;
    const mayHavePsOpen = effectiveLine.includes("@'") || effectiveLine.includes('@"');
    const mayHaveHeredoc = effectiveLine.includes("<<");
    for (let i = 0; i < effectiveLine.length; i++) {
      const ch = effectiveLine[i];
      if (quote === "'") {
        if (ch === "'") quote = null;
        continue;
      }
      if (quote === "$'") {
        // ANSI-C: \' es un escape y no cierra el string.
        if (ch === "\\" && i + 1 < effectiveLine.length) i++;
        else if (ch === "'") quote = null;
        continue;
      }
      if (quote === '"') {
        if (ch === "\\" && i + 1 < effectiveLine.length) {
          i++;
          continue;
        }
        if (ch === '"') quote = null;
        continue;
      }
      if (ch === "\\" && i + 1 < effectiveLine.length) {
        i++;
        continue;
      }
      // PowerShell here-string opener `@'` / `@"` at the end of the line (B2/R3)
      if (
        mayHavePsOpen &&
        ch === "@" &&
        (effectiveLine[i + 1] === "'" || effectiveLine[i + 1] === '"') &&
        /^[ \t]*$/.test(effectiveLine.slice(i + 2))
      ) {
        psOpen = { quote: effectiveLine[i + 1], at: i };
        break;
      }
      if (ch === "$" && effectiveLine[i + 1] === "'") {
        quote = "$'";
        i++;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        continue;
      }
      if (isCommentStart(effectiveLine, i)) break;

      // R2: `<<` inside `$((…))` / `((…))` is a shift operator, not a heredoc.
      if (mayHaveHeredoc && (ch === "$" || ch === "(")) {
        const end = skipArithmetic(effectiveLine, i);
        if (end >= 0) {
          i = end - 1;
          continue;
        }
      }

      if (mayHaveHeredoc && ch === "<" && effectiveLine[i + 1] === "<" && effectiveLine[i + 2] !== "<") {
        HEREDOC_OPEN_RE.lastIndex = i;
        const m = HEREDOC_OPEN_RE.exec(effectiveLine);
        if (m) {
          const delim = m[2] || m[3];
          if (!lineIndex) lineIndex = buildHeaderLineIndex(effectiveLine);
          const kind = classifyHeredocConsumer(lineIndex, i);
          pending.push({ delim, kind, isInterpreter: kind !== null, quoted: Boolean(m[2]), bodyLines: [] });
          i += m[0].length - 1;
        }
      }
    }

    const hasPending = pendingHead < pending.length;
    carryQuote = psOpen ? null : quote;
    if (psOpen && !hasPending) {
      const prefix = effectiveLine.slice(0, psOpen.at);
      const assignMatch = prefix.match(/(?:^|[;&|(\s])(\$[A-Za-z_]\w*)\s*=\s*$/);
      psHere = {
        quote: psOpen.quote,
        bodyLines: [],
        argKind: classifyHereStringArgConsumer(prefix),
        assignVar: assignMatch ? assignMatch[1].toLowerCase() : null,
      };
    } else if (psOpen && hasPending) {
      pendingNeutralizedQuotes.add(psOpen.quote);
    }

    // El opener `@'` / `@"` se reemplaza por un literal vacio balanceado: la comilla no puede
    // quedar abierta para el splitter del guard (GOZS-809 / L-003 #8 también cuando hay heredoc pendiente).
    strippedAllLines.push(psOpen ? effectiveLine.slice(0, psOpen.at) + "''" : effectiveLine);
    compactedLines.push(line);
  }

  // Comilla arrastrada sin cerrar al final: bash lo rechaza; volver al reinicio por línea (defensa en profundidad).
  if (carryQuote !== null && !opts.noCarry) return parseHeredocs(cmd, { noCarry: true });

  // Handle unclosed (e.g. truncated) heredocs or here-strings
  if (psHere !== null) {
    const lineCount = psHere.bodyLines.length;
    records.push({
      kind: null,
      isInterpreter: false,
      delim: `${psHere.quote}@`,
      body: psHere.bodyLines.join("\n"),
      lineCount,
      closed: false,
      isPsHereString: true,
    });
    compactedLines.push(heredocLabel(lineCount));
    // Un here-string sin cerrar no oculta texto al guard (GOZS-809).
    // Sin comillas: una comilla suelta del cuerpo abriria un string que taparia lo que sigue.
    for (const b of psHere.bodyLines) strippedAllLines.push(b.replace(/['"]/g, " "));
  }
  for (let pIdx = pendingHead; pIdx < pending.length; pIdx++) {
    const cur = pending[pIdx];
    // Un heredoc sin cerrar no oculta texto al guard: el comando nunca llega recortado.
    strippedAllLines.push(...cur.bodyLines);
    const lineCount = cur.bodyLines.length;
    records.push({
      kind: cur.kind,
      isInterpreter: cur.isInterpreter,
      delim: cur.delim,
      body: cur.bodyLines.join("\n"),
      lineCount,
      closed: false,
      isPsHereString: false,
    });
    if (cur.isInterpreter) {
      compactedLines.push(...cur.bodyLines);
    } else {
      compactedLines.push(heredocLabel(lineCount));
    }
  }

  return {
    records,
    strippedAll: strippedAllLines.join("\n"),
    compactedData: compactedLines.join("\n"),
  };
}

/**
 * Compact DATA heredoc/here-string bodies to `‹heredoc: N líneas›` while keeping
 * interpreter heredoc bodies intact (B2).
 */
export function compactDataHeredocs(cmd) {
  return parseHeredocs(cmd).compactedData;
}

/**
 * Extract all stdin-fed interpreter code bodies from a shell command:
 * 1. Heredocs / PowerShell here-strings feeding an interpreter (`python3 - <<EOF`, `node <<EOF`, `bash -s <<EOF`, `cat <<EOF | python3`).
 * 2. Pipes from `echo`/`printf`/`Write-Output` into an interpreter (`echo "gh pr create --fill" | bash`, `printf '...' | python3`, `Write-Output '...' | iex`).
 * 3. Bash here-strings (`bash <<< "gh pr create --fill"`).
 * 4. Bare string literals piped into an interpreter (`"gh pr create" | pwsh -Command -`, `'…' | python -`, `"…" | iex`).
 * @returns {Array<{ kind: string, code: string }>}
 */
export function extractStdinInterpreterInvocations(cmd) {
  const parsed = parseHeredocs(cmd);
  const invocations = [];

  for (const r of parsed.records) {
    if (r.isInterpreter && r.body.trim()) {
      invocations.push({ kind: r.kind, code: r.body });
    }
  }

  // Fast-path: remaining checks only match pipes (`|`) or bash here-strings (`<<<`).
  if (!parsed.strippedAll.includes("|") && !parsed.strippedAll.includes("<<<")) {
    return invocations;
  }

  // Scan top-level clauses (after stripping heredoc bodies) for `echo/printf/Write-Output ... | <interp>` and `<interp> <<< "..."`
  for (const rawLine of joinQuotedLines(parsed.strippedAll)) {
    for (const clause of splitClausesOnLine(rawLine)) {
      const pipeParts = splitPipesInClause(clause);
      for (let i = 0; i < pipeParts.length; i++) {
        const part = pipeParts[i];
        // Here-string: `bash <<< "cmd"` or `python3 - <<< 'code'`
        const hsIdx = findUnquotedHereString(part);
        if (hsIdx >= 0) {
          const left = part.slice(0, hsIdx);
          const right = part.slice(hsIdx + 3).trim();
          const kind = classifyStdinInterpreter(left);
          if (kind && right) {
            const rhsTokens = tokenizeSegment(right);
            if (rhsTokens.length > 0) invocations.push({ kind, code: rhsTokens[0] });
          }
        }

        // Pipe into interpreter: `echo "..." | bash`, `printf '...' | python3`, `Write-Output "..." | iex`
        if (i + 1 < pipeParts.length) {
          const nextKind = classifyStdinInterpreter(pipeParts[i + 1]);
          if (nextKind) {
            const producerTokens = tokenizeSegment(part);
            // R3: a bare string literal is a PowerShell producer (`"gh pr create" | pwsh -Command -`, `'…' | python -`, `"…" | iex`)
            if (producerTokens.length === 1 && /^\s*(["'])[\s\S]*\1\s*$/.test(part)) {
              if (producerTokens[0].trim()) invocations.push({ kind: nextKind, code: producerTokens[0] });
              continue;
            }
            const pIdx = skipCommandWrappers(producerTokens);
            const pBin = (producerTokens[pIdx] || "").split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
            if (pBin === "echo" || pBin === "printf" || pBin === "write-output") {
              const args = [];
              for (let j = pIdx + 1; j < producerTokens.length; j++) {
                const t = producerTokens[j];
                if (pBin === "echo" && /^-[neE]+$/.test(t) && args.length === 0) continue;
                if (pBin === "write-output" && /^-inputobject$/i.test(t) && args.length === 0) continue;
                args.push(t);
              }
              const payload = args.join(" ").trim();
              if (payload) invocations.push({ kind: nextKind, code: payload });
            }
          }
        }
      }
    }
  }

  return invocations;
}

/** Normalize a PowerShell variable token (`$s` or `${s}`) to lowercase `$s`, or null. */
function normalizePsVar(tok) {
  const m = String(tok || "").trim().match(/^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))$/);
  return m ? `$${(m[1] || m[2]).toLowerCase()}` : null;
}

/**
 * Extract interpreter invocations that consume a PowerShell here-string previously assigned
 * to a variable (`$s = @'...'@; $s | node -`, `Write-Output $s | python3 -`, `iex $s`,
 * `pwsh -Command $s`, `node -e $s`, etc.).
 * @returns {Array<{ kind: string, code: string, varName: string }>}
 */
export function extractPsVarHereStringInvocations(cmd) {
  const s = String(cmd || "");
  if (!s.includes("@'") && !s.includes('@"')) return [];
  const parsed = parseHeredocs(s);
  const varBodies = new Map();
  for (const r of parsed.records) {
    if (r.isPsHereString && r.closed && r.assignVar && r.body.trim()) {
      varBodies.set(r.assignVar, r.body);
    }
  }
  if (varBodies.size === 0) return [];

  const invocations = [];
  for (const rawLine of joinQuotedLines(parsed.strippedAll)) {
    for (const clause of splitClausesOnLine(rawLine)) {
      const pipeParts = splitPipesInClause(clause);
      for (let i = 0; i < pipeParts.length; i++) {
        const part = pipeParts[i];
        const tokens = tokenizeSegment(part);

        // Pipe: `$s | node -` or `Write-Output $s | python3 -`
        if (i + 1 < pipeParts.length) {
          const nextKind = classifyStdinInterpreter(pipeParts[i + 1]);
          if (nextKind) {
            if (tokens.length === 1) {
              const vn = normalizePsVar(tokens[0]);
              if (vn && varBodies.has(vn)) {
                invocations.push({ kind: nextKind, code: varBodies.get(vn), varName: vn });
                continue;
              }
            }
            const pIdx = skipCommandWrappers(tokens);
            const pBin = (tokens[pIdx] || "").split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
            if (pBin === "echo" || pBin === "printf" || pBin === "write-output") {
              for (let j = pIdx + 1; j < tokens.length; j++) {
                const vn = normalizePsVar(tokens[j]);
                if (vn && varBodies.has(vn)) {
                  invocations.push({ kind: nextKind, code: varBodies.get(vn), varName: vn });
                  break;
                }
              }
            }
          }
        }

        // Direct argument: `iex $s`, `Invoke-Expression $s`, `pwsh -Command $s`, `node -e $s`, `python -c $s`, `bash -c $s`
        const idx = skipCommandWrappers(tokens);
        if (idx >= tokens.length) continue;
        const bin = tokens[idx].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
        if (bin === "iex" || bin === "invoke-expression" || bin === "eval") {
          let j = idx + 1;
          if (tokens[j] && (/^-(?:c|command)$/i.test(tokens[j]) || tokens[j] === "--")) j++;
          const vn = normalizePsVar(tokens[j]);
          if (vn && varBodies.has(vn)) {
            invocations.push({ kind: bin === "eval" ? "shell" : "pwsh", code: varBodies.get(vn), varName: vn });
          }
          continue;
        }
        let kind = null;
        if (bin === "pwsh" || bin === "powershell") kind = "pwsh";
        else if (/^(node(js)?|bun)$/.test(bin)) kind = "node";
        else if (/^python(\d+(\.\d+)*)?$/.test(bin) || bin === "py") kind = "python";
        else if (/^(ba|z|da)?sh$/.test(bin)) kind = "shell";
        if (!kind) continue;

        for (let j = idx + 1; j < tokens.length; j++) {
          const t = tokens[j];
          if (t === "--") break;
          const isCodeFlag =
            (kind === "pwsh" && /^-(?:c|command)$/i.test(t)) ||
            (kind === "node" && (t === "-e" || t === "--eval" || t === "-p" || t === "--print")) ||
            ((kind === "python" || kind === "shell") && /^-[a-zA-Z]*c$/.test(t));
          if (isCodeFlag) {
            const vn = normalizePsVar(tokens[j + 1]);
            if (vn && varBodies.has(vn)) {
              invocations.push({ kind, code: varBodies.get(vn), varName: vn });
            }
            break;
          }
        }
      }
    }
  }
  return invocations;
}

/**
 * Extract unescaped `$(...)` subexpressions inside expandable PowerShell double-quoted
 * here-strings (`@"..."@`). Single-quoted `@'...'@` never expands `$(...)`.
 * @returns {string[]}
 */
export function extractPsHereStringSubstitutions(cmd) {
  const s = String(cmd || "");
  if (!s.includes('@"') || !s.includes("$(")) return [];
  const parsed = parseHeredocs(s);
  const subs = [];
  for (const r of parsed.records) {
    if (!r.isPsHereString || r.delim !== '"@' || !r.body.includes("$(")) continue;
    const body = r.body;
    for (let i = 0; i < body.length; i++) {
      if (body[i] === "`" && i + 1 < body.length) {
        i++;
        continue;
      }
      if (body[i] === "$" && body[i + 1] === "(") {
        let j = i + 2;
        let depth = 1;
        let quote = null;
        let inner = "";
        while (j < body.length && depth > 0) {
          const ch = body[j];
          if (quote === "'") {
            if (ch === "'") quote = null;
            inner += ch;
            j++;
            continue;
          }
          if (quote === '"') {
            if (ch === "`" && j + 1 < body.length) {
              inner += ch + body[j + 1];
              j += 2;
              continue;
            }
            if (ch === '"') quote = null;
            inner += ch;
            j++;
            continue;
          }
          if (ch === "`" && j + 1 < body.length) {
            inner += ch + body[j + 1];
            j += 2;
            continue;
          }
          if (ch === "'" || ch === '"') {
            quote = ch;
            inner += ch;
            j++;
            continue;
          }
          if (ch === "(") {
            depth++;
            inner += ch;
            j++;
            continue;
          }
          if (ch === ")") {
            depth--;
            if (depth === 0) {
              j++;
              break;
            }
            inner += ch;
            j++;
            continue;
          }
          inner += ch;
          j++;
        }
        if (inner.trim()) subs.push(inner.trim());
        i = j - 1;
      }
    }
  }
  return subs;
}

/** `#` inicia un comentario de bash al comienzo, tras espacio o tras `; & | ( )`. */
function isCommentStart(line, i) {
  return line[i] === "#" && (i === 0 || /[\s;&|()]/.test(line[i - 1]));
}

/**
 * Une las líneas físicas que continúan un string entre comillas abierto, para que
 * cláusulas y pipes se separen sobre líneas lógicas (GOZS-804). Recorrido lineal.
 */
function joinQuotedLines(text) {
  const out = [];
  let cur = "";
  let quote = null;
  let open = false;
  for (const line of text.split(/\r?\n/)) {
    cur = open ? `${cur}\n${line}` : line;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote === "'") {
        if (ch === "'") quote = null;
      } else if (quote === "$'") {
        if (ch === "\\" && i + 1 < line.length) i++;
        else if (ch === "'") quote = null;
      } else if (quote === '"') {
        if (ch === "\\" && i + 1 < line.length) i++;
        else if (ch === '"') quote = null;
      } else if (ch === "\\" && i + 1 < line.length) i++;
      else if (ch === "$" && line[i + 1] === "'") {
        quote = "$'";
        i++;
      } else if (ch === "'" || ch === '"') quote = ch;
      else if (isCommentStart(line, i)) break;
    }
    open = quote !== null;
    if (!open) out.push(cur);
  }
  if (open) return text.split(/\r?\n/); // comilla sin cerrar (inválido en bash): reinicio por línea
  return out;
}

function findUnquotedHereString(s) {
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < s.length) {
        i++;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < s.length) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "<" && s[i + 1] === "<" && s[i + 2] === "<") return i;
  }
  return -1;
}
