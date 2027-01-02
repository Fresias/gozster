import * as React from "react";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./table";
import { Button } from "./button";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Search } from "./icons-iniciales";
import { EmptyState } from "./empty-state";
import { Skeleton } from "./skeleton";

/** Filas de esqueleto de la primera carga. */
const FILAS_ESQUELETO = 5;

export interface ColumnDef<TData, TValue = unknown> {
  id?: string;
  accessorKey?: keyof TData | string;
  header:
    | React.ReactNode
    | ((context: {
        column: ColumnDef<TData, TValue>;
        isSorted: false | "asc" | "desc";
        toggleSorting: () => void;
      }) => React.ReactNode);
  cell?: (context: {
    row: TData;
    value: TValue;
    index: number;
  }) => React.ReactNode;
  sortable?: boolean;
  enableSorting?: boolean;
  className?: string;
  headerClassName?: string;
  cellProps?:
    | (React.TdHTMLAttributes<HTMLTableCellElement> & Record<string, any>)
    | ((context: {
        row: TData;
        value: TValue;
        index: number;
      }) => React.TdHTMLAttributes<HTMLTableCellElement> & Record<string, any>);
  /** Lugar de la columna en la tarjeta mobile (< 768 px). Si ninguna columna lo declara, la tabla se comporta como hoy. */
  mobile?: "title" | "meta" | "action";
}

export interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  pageSize?: number;
  showPagination?: boolean;
  searchKey?: keyof TData | string;
  searchPlaceholder?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  /** Qué hacer cuando no hay filas («Quitar filtros»). */
  emptyAction?: React.ReactNode;
  /** Primera carga: filas de esqueleto en lugar del vacío. Con filas ya cargadas no cambia nada. */
  cargando?: boolean;
  /** Error de carga, con su reintento: ocupa el lugar del vacío. */
  error?: React.ReactNode;
  className?: string;
  containerClassName?: string;
  tableClassName?: string;
  /** Studio v3 (K6): tabla incrustada en una tarjeta con barra propia, sin borde ni radio propios. */
  embedded?: boolean;
  headerRowClassName?: string;
  rowClassName?: string | ((row: TData, index: number) => string);
  paginationClassName?: string;
  onRowClick?: (row: TData) => void;
  onRowPointerDown?: (row: TData) => void;
  onRowMouseEnter?: (row: TData) => void;
  /** M11: la fila que el usuario acaba de crear entra con `[data-nuevo="true"]` (08-movimiento.css). */
  rowNuevo?: (row: TData) => boolean;
  /**
   * GOZS-1571: sin paginador, monta solo las primeras N filas ya filtradas y ordenadas (el resto lo suma
   * quien la usa, p. ej. al hacer scroll). La fila nueva (`rowNuevo`) entra aunque caiga más abajo.
   */
  filasMontadas?: number;
  tableTestId?: string;
  rowTestId?: string | ((row: TData, index: number) => string);
  isMobile?: boolean;
}

/** true solo en pantallas < 768 px. En servidor y en tests devuelve false: se renderiza la tabla de siempre. */
function useEsMovil() {
  return React.useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") return () => {};
      const mq = window.matchMedia("(max-width: 767px)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(max-width: 767px)").matches,
    () => false,
  );
}

export function DataTable<TData>({
  columns,
  data,
  pageSize = 15,
  showPagination = true,
  searchKey,
  searchPlaceholder = "Buscar…",
  emptyTitle = "Sin resultados",
  emptyDescription = "No se encontraron elementos que coincidan con la búsqueda.",
  emptyAction,
  cargando = false,
  error,
  className,
  containerClassName,
  tableClassName,
  embedded = false,
  headerRowClassName,
  rowClassName,
  paginationClassName,
  onRowClick,
  onRowPointerDown,
  onRowMouseEnter,
  rowNuevo,
  filasMontadas,
  tableTestId,
  rowTestId,
  isMobile: isMobileProp,
}: DataTableProps<TData>) {
  const [pageIndex, setPageIndex] = React.useState(0);
  const [searchTerm, setSearchTerm] = React.useState("");
  const [sortKey, setSortKey] = React.useState<string | null>(null);
  const [sortOrder, setSortOrder] = React.useState<"asc" | "desc" | null>(null);

  // Helper to extract value by accessorKey
  const getCellValue = (item: TData, col: ColumnDef<TData>): any => {
    const key = (col.accessorKey || col.id) as keyof TData | undefined;
    if (!key) return undefined;
    return item[key];
  };

  const filteredData = React.useMemo(() => {
    if (!searchTerm || !searchKey) return data;
    const term = searchTerm.toLowerCase().trim();
    return data.filter((item) => {
      const val = item[searchKey as keyof TData];
      if (val === null || val === undefined) return false;
      return String(val).toLowerCase().includes(term);
    });
  }, [data, searchTerm, searchKey]);

  const sortedData = React.useMemo(() => {
    if (!sortKey || !sortOrder) return filteredData;
    const col = columns.find((c) => (c.id || c.accessorKey) === sortKey);
    if (!col) return filteredData;

    return [...filteredData].sort((a, b) => {
      const valA = getCellValue(a, col);
      const valB = getCellValue(b, col);

      if (valA === valB) return 0;
      if (valA === null || valA === undefined) return 1;
      if (valB === null || valB === undefined) return -1;

      if (typeof valA === "number" && typeof valB === "number") {
        return sortOrder === "asc" ? valA - valB : valB - valA;
      }

      const strA = String(valA).toLowerCase();
      const strB = String(valB).toLowerCase();
      return sortOrder === "asc"
        ? strA.localeCompare(strB)
        : strB.localeCompare(strA);
    });
  }, [filteredData, sortKey, sortOrder, columns]);

  // Reset page when filter or data changes
  React.useEffect(() => {
    setPageIndex(0);
  }, [searchTerm, data]);

  const totalRows = sortedData.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const currentPage = Math.min(pageIndex, totalPages - 1);
  const currentCount = totalRows === 0 ? 0 : Math.min((currentPage + 1) * pageSize, totalRows);

  const paginatedData = React.useMemo(() => {
    if (!showPagination) {
      if (filasMontadas === undefined || sortedData.length <= filasMontadas) return sortedData;
      const nueva = rowNuevo ? sortedData.findLastIndex(rowNuevo) : -1;
      return sortedData.slice(0, Math.max(filasMontadas, nueva + 1));
    }
    const start = currentPage * pageSize;
    return sortedData.slice(start, start + pageSize);
  }, [sortedData, currentPage, pageSize, showPagination, filasMontadas, rowNuevo]);

  const handleSort = (columnId: string) => {
    if (sortKey === columnId) {
      if (sortOrder === "asc") setSortOrder("desc");
      else if (sortOrder === "desc") {
        setSortOrder(null);
        setSortKey(null);
      }
    } else {
      setSortKey(columnId);
      setSortOrder("asc");
    }
  };

  // El hook se llama siempre (rules-of-hooks); la prop, si viene, manda.
  const esMovilViewport = useEsMovil();
  const esMovil = isMobileProp ?? esMovilViewport;
  const usaTarjetas = esMovil && columns.some((c) => c.mobile);
  const enSlot = (slot: ColumnDef<TData>["mobile"]) => columns.filter((c) => c.mobile === slot);
  const colKey = (col: ColumnDef<TData>, i: number) => (col.id || col.accessorKey || i).toString();
  const renderCell = (col: ColumnDef<TData>, row: TData, index: number) => {
    const value = getCellValue(row, col);
    return col.cell ? col.cell({ row, value, index }) : ((value as React.ReactNode) ?? "—");
  };

  const esqueleto = cargando && !error && paginatedData.length === 0;
  const sinFilas = error ?? (
    <EmptyState bordered={false} title={emptyTitle} description={emptyDescription} action={emptyAction} />
  );

  return (
    <div className={cn("w-full space-y-3", className)} aria-busy={esqueleto || undefined}>
      {esqueleto && (
        <span role="status" className="sr-only">
          Cargando datos
        </span>
      )}
      {searchKey && (
        <div className="flex items-center gap-2 max-w-sm">
          <div className="relative w-full">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full rounded-xl border border-border/80 bg-background pl-9 pr-3 py-2 text-xs sm:text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
        </div>
      )}

      {usaTarjetas ? (
        <ul className="divide-y divide-border-subtle" data-testid={tableTestId ? `${tableTestId}-mobile` : undefined}>
          {esqueleto
            ? Array.from({ length: FILAS_ESQUELETO }, (_, i) => (
                <li key={i} className="space-y-2 px-4 py-3" aria-hidden="true">
                  <Skeleton shape="text" style={{ width: "55%" }} />
                  <Skeleton shape="text" style={{ width: "80%" }} />
                </li>
              ))
            : paginatedData.length === 0 && <li>{sinFilas}</li>}
          {paginatedData.map((row, rowIdx) => (
            <li
              key={rowIdx}
              data-nuevo={rowNuevo?.(row) ? "true" : undefined}
              onClick={() => onRowClick?.(row)}
              onPointerDown={() => onRowPointerDown?.(row)}
              onMouseEnter={() => onRowMouseEnter?.(row)}
              className={cn("space-y-2 px-4 py-3", onRowClick && "cursor-pointer active:bg-muted/60")}
            >
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  {enSlot("title").map((col, i) => (
                    <React.Fragment key={colKey(col, i)}>{renderCell(col, row, rowIdx)}</React.Fragment>
                  ))}
                </div>
                {enSlot("action").map((col, i) => (
                  <div key={colKey(col, i)} className="shrink-0">{renderCell(col, row, rowIdx)}</div>
                ))}
              </div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                {enSlot("meta").map((col, i) => (
                  <div key={colKey(col, i)} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{typeof col.header === "function" ? null : col.header}</dt>
                    <dd className="mt-0.5 text-sm text-foreground">{renderCell(col, row, rowIdx)}</dd>
                  </div>
                ))}
              </dl>
            </li>
          ))}
        </ul>
      ) : (
        <div
          className={cn(
            embedded ? "overflow-hidden" : "rounded-xl border border-border bg-card shadow-none overflow-hidden",
            containerClassName,
          )}
        >
          <Table className={tableClassName} embedded={embedded} data-testid={tableTestId}>
            <TableHeader>
              <TableRow className={headerRowClassName}>
                {columns.map((col, idx) => {
                  const colId = (col.id || col.accessorKey || idx).toString();
                  const isSortable = col.sortable ?? col.enableSorting ?? false;
                  const isCurrentSorted = sortKey === colId;
                  const currentDirection = isCurrentSorted ? sortOrder : false;

                  const ariaSortValue: "ascending" | "descending" | "none" | undefined = isSortable
                    ? isCurrentSorted && sortOrder === "asc"
                      ? "ascending"
                      : isCurrentSorted && sortOrder === "desc"
                        ? "descending"
                        : "none"
                    : undefined;

                  return (
                    <TableHead
                      key={colId}
                      role="columnheader"
                      aria-sort={ariaSortValue}
                      className={cn(col.headerClassName)}
                    >
                      {isSortable ? (
                        <button
                          type="button"
                          onClick={() => handleSort(colId)}
                          className="inline-flex items-center gap-1.5 hover:text-foreground transition-colors cursor-pointer select-none -ml-1 px-1 py-0.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring s-tabla__orden"
                        >
                          {typeof col.header === "function"
                            ? col.header({
                                column: col,
                                isSorted: currentDirection || false,
                                toggleSorting: () => handleSort(colId),
                              })
                            : col.header}
                          {isCurrentSorted ? (
                            sortOrder === "asc" ? (
                              <ArrowUp className="h-3.5 w-3.5 text-foreground" />
                            ) : (
                              <ArrowDown className="h-3.5 w-3.5 text-foreground" />
                            )
                          ) : (
                            <ArrowUpDown className="h-3 w-3 opacity-50" />
                          )}
                        </button>
                      ) : typeof col.header === "function" ? (
                        col.header({
                          column: col,
                          isSorted: false,
                          toggleSorting: () => {},
                        })
                      ) : (
                        col.header
                      )}
                    </TableHead>
                  );
                })}
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedData.length > 0 ? (
                paginatedData.map((row, rowIdx) => (
                  <TableRow
                    key={rowIdx}
                    data-testid={
                      typeof rowTestId === "function"
                        ? rowTestId(row, rowIdx)
                        : rowTestId
                    }
                    data-nuevo={rowNuevo?.(row) ? "true" : undefined}
                    onClick={() => onRowClick?.(row)}
                    onPointerDown={() => onRowPointerDown?.(row)}
                    onMouseEnter={() => onRowMouseEnter?.(row)}
                    className={cn(
                      onRowClick && "cursor-pointer hover:bg-muted/60 transition-colors",
                      typeof rowClassName === "function" ? rowClassName(row, rowIdx) : rowClassName,
                    )}
                  >
                    {columns.map((col, colIdx) => {
                      const colId = (col.id || col.accessorKey || colIdx).toString();
                      const val = getCellValue(row, col);
                      const extraProps = typeof col.cellProps === "function"
                        ? col.cellProps({ row, value: val, index: rowIdx })
                        : col.cellProps;
                      return (
                        <TableCell key={colId} className={col.className} {...extraProps}>
                          {col.cell
                            ? col.cell({ row, value: val, index: rowIdx })
                            : (val as React.ReactNode) ?? "—"}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))
              ) : esqueleto ? (
                Array.from({ length: FILAS_ESQUELETO }, (_, i) => (
                  <TableRow key={i} aria-hidden="true">
                    {columns.map((col, c) => (
                      <TableCell key={colKey(col, c)} className={col.className}>
                        <Skeleton shape="text" style={{ width: c === 0 ? "70%" : "45%" }} />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={columns.length}
                    className="h-32 text-center p-0"
                  >
                    {sinFilas}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}

      {showPagination && (
        <div className={cn("flex items-center justify-between gap-3 px-4 py-3 text-xs text-muted-foreground select-none md:px-1 md:py-2", "s-pag", paginationClassName)}>
          <div data-testid="data-table-legend" className="s-pag__info">
            Mostrando {currentCount} de {totalRows}
          </div>
          <div className="flex items-center gap-2 s-pag__nav">
            <Button
              variant="outline"
              size="icon"
              onClick={() => setPageIndex((prev) => Math.max(0, prev - 1))}
              disabled={currentPage === 0}
              aria-label="Página anterior"
              className="md:w-auto md:gap-1 md:px-3"
            >
              <ChevronLeft className="size-4" />
              <span className="hidden md:inline">Anterior</span>
            </Button>
            <div className="text-xs font-medium text-foreground px-2">
              Página {currentPage + 1} de {totalPages}
            </div>
            <Button
              variant="outline"
              size="icon"
              onClick={() => setPageIndex((prev) => Math.min(totalPages - 1, prev + 1))}
              disabled={currentPage >= totalPages - 1}
              aria-label="Página siguiente"
              className="md:w-auto md:gap-1 md:px-3"
            >
              <span className="hidden md:inline">Siguiente</span>
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
