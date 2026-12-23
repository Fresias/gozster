"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { PageHeader } from "@/components/ui/page-header";
import { FilterBar, Toolbar } from "@/components/ui/toolbar";
import { StatusBadge, type StatusBadgeVariant } from "@/components/ui/status-badge";
import { StudioButton, StudioInput, StudioTabs } from "@/components/coach/glass";
import { anotarOrigenFicha, rutaFichaAlumno, TIPO_FICHA_ENTRA } from "@/lib/ficha-en-url";
import { adelantarFichaAlumno } from "@/lib/intencion-studio";
import { formatearFechaBaja } from "@/lib/baja-alumno";
import {
  diasSinEntrenar,
  filtroDirectorioDeGestion,
  leerFiltroGestion,
  queryFiltroGestion,
  type EstadoGestion,
  type FiltroGestion,
  type ModalidadGestion,
  type PagoGestion,
} from "@/lib/gestion-alumnos";
import { createClient } from "@/lib/supabase/browser";
import { claveConteoAlumnos, claveVistaAlumnos, useVistaAlumnos } from "@/store/use-vista-alumnos";
import type { AlumnoVista } from "@/services/vista-alumnos-service";

/**
 * GOZS-1502 · Gestión de alumnos (`/studio/alumnos`, botón «Alumnos» de Studio). Listado completo con
 * búsqueda y filtros de estado, modalidad y pago, paginado con keyset en la base (`vista_alumnos`,
 * GOZS-1445): no trae a todos los alumnos al cliente. Los filtros viven en la URL; al abrir la ficha
 * se anota el origen (GOZS-1490) y «Volver» trae el listado con los mismos filtros.
 */

const MODALIDADES: ReadonlyArray<{ id: ModalidadGestion; label: string }> = [
  { id: "FUNCIONAL", label: "Funcional" },
  { id: "BOXEO", label: "Boxeo" },
  { id: "RUTINAS", label: "Rutinas" },
];

const PAGOS: ReadonlyArray<{ id: PagoGestion; label: string }> = [
  { id: "al_dia", label: "Al día" },
  { id: "pendiente", label: "Pendiente" },
  { id: "debe", label: "Debe" },
];

const CUOTA: Record<string, { label: string; variant: StatusBadgeVariant }> = {
  AL_DIA: { label: "Al día", variant: "success" },
  PENDIENTE: { label: "Pendiente", variant: "warning" },
  VENCIDA: { label: "Debe", variant: "destructive" },
  EN_PAUSA: { label: "En pausa", variant: "neutral" },
  SIN_PLAN: { label: "Sin plan", variant: "neutral" },
};

const nombreModalidad = (a: string) => MODALIDADES.find((m) => m.id === a)?.label ?? a;

function textoDiasSinEntrenar(ultimo: string | null): string {
  const dias = diasSinEntrenar(ultimo);
  if (dias === null) return "Nunca entrenó";
  if (dias === 0) return "Hoy";
  return dias === 1 ? "1 día" : `${dias} días`;
}

export function GestionAlumnos({ userId }: { userId: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filtro = React.useMemo(() => leerFiltroGestion(params), [params]);

  // La URL es la fuente de los filtros: «Volver» desde la ficha la restaura tal cual.
  const aplicar = React.useCallback(
    (cambio: Partial<FiltroGestion>) => {
      router.replace(`${pathname}${queryFiltroGestion({ ...filtro, ...cambio })}`, { scroll: false });
    },
    [router, pathname, filtro],
  );

  // Búsqueda: se escribe en el campo y se aplica a la URL con una pausa corta.
  const [busqueda, setBusqueda] = React.useState(filtro.q);
  React.useEffect(() => setBusqueda(filtro.q), [filtro.q]);
  React.useEffect(() => {
    if (busqueda.trim() === filtro.q) return;
    const t = setTimeout(() => aplicar({ q: busqueda }), 250);
    return () => clearTimeout(t);
  }, [busqueda, filtro.q, aplicar]);

  const filtroRpc = React.useMemo(() => filtroDirectorioDeGestion(filtro), [filtro]);
  const clave = claveVistaAlumnos(userId, filtroRpc);
  const lista = useVistaAlumnos((s) => (clave ? s.porClave[clave] : undefined));
  // Los contadores no dependen del chip de pago: cambiarlo no los vuelve a pedir (GOZS-1672).
  const conteo = useVistaAlumnos((s) => s.conteos[claveConteoAlumnos(userId, filtroRpc)]);
  const version = useVistaAlumnos((s) => s.version);

  React.useEffect(() => {
    if (!userId) return;
    void useVistaAlumnos.getState().cargar(createClient(), userId, filtroRpc);
    // `clave` resume usuario y filtro; `version` sube con altas, bajas y cobros.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clave, version]);

  const cargarMas = React.useCallback(() => {
    if (!userId) return;
    void useVistaAlumnos.getState().cargarMas(createClient(), userId, filtroRpc);
  }, [userId, filtroRpc]);

  const abrirFicha = (alumno: AlumnoVista) => {
    anotarOrigenFicha();
    router.push(rutaFichaAlumno(alumno.id), { transitionTypes: [TIPO_FICHA_ENTRA] });
  };

  const cargando = Boolean(userId) && (!lista || lista.cargando);
  const filas = lista?.filas ?? [];
  const deBaja = filtro.estado === "bajas";
  const hayFiltros = Boolean(filtro.q || filtro.pago || filtro.modalidad);

  const columnas: ColumnDef<AlumnoVista>[] = [
    {
      id: "alumno",
      header: "Alumno",
      mobile: "title",
      cell: ({ row }) => (
        <div className="min-w-0">
          <p className="truncate font-medium text-foreground">{row.nombre_completo}</p>
          {row.email && <p className="truncate text-xs text-muted-foreground">{row.email}</p>}
        </div>
      ),
    },
    {
      id: "modalidad",
      header: "Modalidad",
      mobile: "meta",
      cell: ({ row }) => (
        <span data-testid="gestion-modalidad">
          {row.actividades && row.actividades.length > 0 ? row.actividades.map(nombreModalidad).join(" · ") : "—"}
        </span>
      ),
    },
    {
      id: "cuota",
      header: "Cuota",
      mobile: "meta",
      cell: ({ row }) => {
        const c = row.cuota ? CUOTA[row.cuota] : null;
        return c ? (
          <StatusBadge variant={c.variant} size="sm" data-testid="gestion-cuota">
            {c.label}
          </StatusBadge>
        ) : (
          <span className="text-muted-foreground">—</span>
        );
      },
    },
    deBaja
      ? {
          id: "baja",
          header: "Baja",
          mobile: "meta",
          cell: ({ row }) => <span className="tabular-nums">{row.fecha_baja ? formatearFechaBaja(row.fecha_baja) : "—"}</span>,
        }
      : {
          id: "sin-entrenar",
          header: "Sin entrenar",
          mobile: "meta",
          cell: ({ row }) => (
            <span className="tabular-nums" data-testid="gestion-dias-sin-entrenar">
              {textoDiasSinEntrenar(row.ultimo_entreno_at ?? null)}
            </span>
          ),
        },
  ];

  return (
    <section className="space-y-6" data-testid="gestion-alumnos">
      <PageHeader title="Alumnos" description="Buscá y filtrá a tus alumnos; tocá uno para abrir su ficha." />
    <Card className="min-w-0 p-0">
      <Toolbar
        search={
          <StudioInput
            busqueda
            value={busqueda}
            onValueChange={setBusqueda}
            placeholder="Buscar por nombre, correo o rutina"
            aria-label="Buscar alumnos"
            className="w-full"
            data-testid="gestion-buscar"
          />
        }
      >
        <StudioTabs<EstadoGestion>
          value={filtro.estado}
          onChange={(estado) => aplicar({ estado })}
          aria-label="Estado de los alumnos"
          data-testid="gestion-pestanas-estado"
          size="sm"
          options={[
            { value: "activos", label: "Activos", testId: "gestion-tab-activos", badge: <Cuenta n={conteo?.activos} /> },
            { value: "inactivos", label: "Inactivos", testId: "gestion-tab-inactivos", badge: <Cuenta n={conteo?.inactivos} /> },
            { value: "bajas", label: "Bajas", testId: "gestion-tab-bajas", badge: <Cuenta n={conteo?.baja} /> },
          ]}
        />
      </Toolbar>
      <Toolbar className="border-b border-border pt-0">
        <GrupoFiltro
          rotulo="Modalidad"
          etiqueta="Filtrar por modalidad"
          testId="gestion-modalidad"
          opciones={MODALIDADES}
          valor={filtro.modalidad}
          onCambio={(modalidad) => aplicar({ modalidad })}
        />
        <GrupoFiltro
          rotulo="Cuota"
          etiqueta="Filtrar por estado de pago"
          testId="gestion-pago"
          opciones={PAGOS}
          valor={filtro.pago}
          onCambio={(pago) => aplicar({ pago })}
        />
        {filtro.estado === "inactivos" && (
          <p className="text-xs text-muted-foreground">Sin entrenar hace 7 días o más, o con la membresía no activa.</p>
        )}
      </Toolbar>

      <div className="w-full min-w-0 max-w-full overflow-x-auto">
        <DataTable
          columns={columnas}
          data={filas}
          showPagination={false}
          onRowClick={abrirFicha}
          onRowPointerDown={(alumno) => adelantarFichaAlumno(alumno.id, Date.now(), filas.map((f) => f.id))}
          onRowMouseEnter={(alumno) => adelantarFichaAlumno(alumno.id, Date.now(), filas.map((f) => f.id))}
          rowTestId={(row) => `gestion-fila-${row.id}`}
          tableTestId="gestion-tabla"
          containerClassName="border-0 shadow-none rounded-none"
          rowClassName="cursor-pointer"
          emptyTitle={cargando ? "Cargando alumnos…" : hayFiltros ? "Sin alumnos con estos filtros" : vacio(filtro.estado)}
          emptyDescription={!cargando && hayFiltros ? "Probá quitando algún filtro." : undefined}
        />
        {lista?.siguiente && <MasAlumnos onCargar={cargarMas} cargando={lista.cargandoMas} />}
        {lista?.error && (
          <p role="alert" className="px-4 pb-3 text-sm text-destructive" data-testid="gestion-error">
            No se pudieron cargar los alumnos. {lista.error}
          </p>
        )}
      </div>
    </Card>
    </section>
  );
}

/** Fichas de un filtro con su rótulo; volver a tocar la elegida la quita. */
function GrupoFiltro<T extends string>({
  rotulo,
  etiqueta,
  testId,
  opciones,
  valor,
  onCambio,
}: {
  rotulo: string;
  etiqueta: string;
  testId: string;
  opciones: ReadonlyArray<{ id: T; label: string }>;
  valor: T | null;
  onCambio: (valor: T | null) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="s-t-sec text-muted-foreground" aria-hidden="true">
        {rotulo}
      </span>
      <FilterBar
        aria-label={etiqueta}
        className="flex-wrap"
        value={valor}
        onChange={(v) => onCambio(v === valor ? null : v)}
        options={opciones.map((o) => ({ value: o.id, label: o.label, "data-testid": `${testId}-${o.id}` }))}
      />
    </div>
  );
}

function vacio(estado: EstadoGestion): string {
  if (estado === "bajas") return "Nadie de baja";
  if (estado === "inactivos") return "Nadie inactivo";
  return "No tenés alumnos activos";
}

function Cuenta({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return <span className="text-subtle-foreground tabular-nums">{n}</span>;
}

/** Pide la página siguiente cuando el final de la lista entra en pantalla; el botón queda para teclado. */
function MasAlumnos({ onCargar, cargando }: { onCargar: () => void; cargando: boolean }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observador = new IntersectionObserver((entradas) => {
      if (entradas.some((e) => e.isIntersecting)) onCargar();
    }, { rootMargin: "400px 0px" });
    observador.observe(el);
    return () => observador.disconnect();
  }, [onCargar]);
  return (
    <div ref={ref} className="flex justify-center px-4 py-3">
      <StudioButton
        variant="ghost"
        size="sm"
        onClick={onCargar}
        disabled={cargando}
        aria-busy={cargando}
        data-testid="gestion-cargar-mas"
        className="min-h-11"
      >
        {cargando ? "Cargando alumnos…" : "Ver más alumnos"}
      </StudioButton>
    </div>
  );
}
