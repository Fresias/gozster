// OPT-12: cliente `from()` falso que se comporta como PostgREST para las lecturas de Cobros: aplica
// eq/neq/in/gte/lt/or (keyset), orden y límite, y corta en `max_rows` (1.000) con código 200, sin error.
// Registra cada pedido (tabla, columnas, filtros, orden, límite) para afirmar cómo se leyó.

type Fila = Record<string, unknown>;

export interface PedidoPostgrest {
  tabla: string;
  select: string;
  filtros: Array<{ col: string; op: string; valor: unknown }>;
  orden: string[];
  limite: number | null;
  filasDevueltas: number;
}

function comparar(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""));
}

function cumple(fila: Fila, col: string, op: string, valor: string): boolean {
  const actual = fila[col];
  if (op === "eq") return String(actual) === valor;
  if (op === "neq") return String(actual) !== valor;
  if (op === "lt") return comparar(actual, valor) < 0;
  if (op === "gte") return comparar(actual, valor) >= 0;
  throw new Error(`operador no soportado en el falso: ${op}`);
}

function partirNivelSuperior(texto: string): string[] {
  const partes: string[] = [];
  let nivel = 0;
  let actual = "";
  for (const ch of texto) {
    if (ch === "(") nivel++;
    if (ch === ")") nivel--;
    if (ch === "," && nivel === 0) {
      partes.push(actual);
      actual = "";
    } else actual += ch;
  }
  if (actual) partes.push(actual);
  return partes;
}

function cumpleClausula(fila: Fila, clausula: string): boolean {
  if (clausula.startsWith("and(") && clausula.endsWith(")")) {
    return partirNivelSuperior(clausula.slice(4, -1)).every((c) => cumpleClausula(fila, c));
  }
  const [col, op, ...resto] = clausula.split(".");
  return cumple(fila, col!, op!, resto.join("."));
}

export function crearPostgrestFalso(tablas: Record<string, Fila[]>, maxRows = 1000) {
  const pedidos: PedidoPostgrest[] = [];

  function from(tabla: string) {
    const pedido: PedidoPostgrest = { tabla, select: "", filtros: [], orden: [], limite: null, filasDevueltas: 0 };
    let filas = [...(tablas[tabla] ?? [])];
    const ordenes: Array<{ col: string; asc: boolean }> = [];
    const b = {
      select(cols = "*") {
        pedido.select = cols;
        return b;
      },
      eq(col: string, valor: unknown) {
        pedido.filtros.push({ col, op: "eq", valor });
        filas = filas.filter((f) => cumple(f, col, "eq", String(valor)));
        return b;
      },
      neq(col: string, valor: unknown) {
        pedido.filtros.push({ col, op: "neq", valor });
        filas = filas.filter((f) => cumple(f, col, "neq", String(valor)));
        return b;
      },
      in(col: string, valores: unknown[]) {
        pedido.filtros.push({ col, op: "in", valor: valores });
        const set = new Set(valores.map(String));
        filas = filas.filter((f) => set.has(String(f[col])));
        return b;
      },
      gte(col: string, valor: unknown) {
        pedido.filtros.push({ col, op: "gte", valor });
        filas = filas.filter((f) => cumple(f, col, "gte", String(valor)));
        return b;
      },
      lt(col: string, valor: unknown) {
        pedido.filtros.push({ col, op: "lt", valor });
        filas = filas.filter((f) => cumple(f, col, "lt", String(valor)));
        return b;
      },
      or(expr: string) {
        pedido.filtros.push({ col: "or", op: "or", valor: expr });
        const clausulas = partirNivelSuperior(expr);
        filas = filas.filter((f) => clausulas.some((c) => cumpleClausula(f, c)));
        return b;
      },
      order(col: string, opciones: { ascending?: boolean } = {}) {
        const asc = opciones.ascending ?? true;
        pedido.orden.push(`${col}.${asc ? "asc" : "desc"}`);
        ordenes.push({ col, asc });
        return b;
      },
      limit(n: number) {
        pedido.limite = n;
        return b;
      },
      then<R>(resolve: (v: { data: Fila[]; error: null }) => R, reject?: (e: unknown) => R) {
        let salida = [...filas];
        if (ordenes.length > 0) {
          salida.sort((x, y) => {
            for (const o of ordenes) {
              const c = comparar(x[o.col], y[o.col]);
              if (c !== 0) return o.asc ? c : -c;
            }
            return 0;
          });
        }
        if (pedido.limite != null) salida = salida.slice(0, pedido.limite);
        salida = salida.slice(0, maxRows);
        pedido.filasDevueltas = salida.length;
        pedidos.push(pedido);
        return Promise.resolve({ data: salida, error: null }).then(resolve, reject);
      },
    };
    return b;
  }

  return { from, pedidos };
}
