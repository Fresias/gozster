"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { BaseIcon, Plus, type IconProps } from "@/components/ui/icons-iniciales";
import { Sheet, SheetBody, SheetContent, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { FilterBar, Toolbar } from "@/components/ui/toolbar";
import { StudioButton, StudioIconButton, StudioInput, StudioTabs } from "@/components/coach/glass";
import { useEsMovil } from "@/components/coach/glass/studio-button";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { anotarOrigenFicha, rutaFichaAlumno, TIPO_FICHA_ENTRA, tomarScrollAlumnos } from "@/lib/ficha-en-url";
import { adelantarFichaAlumno } from "@/lib/intencion-studio";
import { usePublicarResumenSeccion } from "@/lib/resumen-cabecera-movil";
import {
  cuentaPorVencer,
  filasPorVencer,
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
import { CUOTA } from "@/lib/estado-cuota";
import { puedeOperarFinanzas } from "@/lib/entrenador-apoyo";
import { molestiasActivasCache, type DolorActivo } from "@/lib/dolor";
import { cuotaDeServidor, type ContextoColumnasAlumnos } from "@/components/coach/directorio/columnas-alumnos";
import { TablaAlumnos } from "@/components/coach/directorio/tabla-alumnos";
import { ListaAlumnosMovil } from "@/components/coach/directorio/lista-alumnos-movil";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useInicioStudioSync } from "@/store/use-inicio-studio-sync";
import type { Perfil } from "@/types/database.types";

// `loading: () => null`: sin eso la primera apertura suspende hasta el límite de la sección y Alumnos entero
// pasa al esqueleto mientras baja la ventana (GOZS-1444, igual que `inicio/diferidos.tsx`).
const InviteStudentModal = dynamic(
  () => import("@/components/coach/invite-student-modal").then((m) => m.InviteStudentModal),
  { loading: () => null },
);

/**
 * GOZS-1502 · Gestión de alumnos (`/studio/alumnos`, botón «Alumnos» de Studio). Listado completo con
 * búsqueda y filtros de estado, modalidad y pago, paginado con keyset en la base (`vista_alumnos`,
 * GOZS-1445): no trae a todos los alumnos al cliente. Los filtros viven en la URL; al abrir la ficha
 * se anota el origen (GOZS-1490) y «Volver» trae el listado con los mismos filtros.
 */

/** Mientras cargan los datos no hay cuentas que escribir. */
export const DESCRIPCION_ALUMNOS = "Buscá y filtrá a tus alumnos.";

/** Filas que se suman con cada «Ver más alumnos». */
const TRAMO = 10;
/** Cuántas filas había a la vista en cada filtro: al volver de la ficha se ven las mismas. */
const tramosVistos = new Map<string, number>();

const MODALIDADES: ReadonlyArray<{ id: ModalidadGestion; label: string }> = [
  { id: "FUNCIONAL", label: "Funcional" },
  { id: "BOXEO", label: "Boxeo" },
  { id: "RUTINAS", label: "Rutina online" },
];

const PAGOS: ReadonlyArray<{ id: PagoGestion; label: string }> = [
  { id: "al_dia", label: CUOTA.AL_DIA.rotulo },
  { id: "pendiente", label: CUOTA.POR_VENCER.rotulo },
  { id: "debe", label: CUOTA.VENCIDA.rotulo },
];

export function GestionAlumnos({
  userId,
  rol = null,
  veFinanzas = true,
}: {
  userId: string | null;
  rol?: string | null;
  /** Sin permiso de montos no se filtra por cuota: la base no la informa. */
  veFinanzas?: boolean;
}) {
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

  const cargarPrimera = () => {
    if (userId) void useVistaAlumnos.getState().cargar(createClient(), userId, filtroRpc);
  };
  const cargarMas = React.useCallback(() => {
    if (!userId) return;
    void useVistaAlumnos.getState().cargarMas(createClient(), userId, filtroRpc);
  }, [userId, filtroRpc]);

  const [altaAbierta, setAltaAbierta] = React.useState(false);
  // GOZS-1741: en el celular la modalidad y la cuota viven en una hoja inferior, no encima de la lista.
  const esMovil = useEsMovil();
  const [filtrosAbiertos, setFiltrosAbiertos] = React.useState(false);

  const abrirFicha = (alumno: Perfil) => {
    anotarOrigenFicha();
    router.push(rutaFichaAlumno(alumno.id), { transitionTypes: [TIPO_FICHA_ENTRA] });
  };

  const cargando = Boolean(userId) && (!lista || lista.cargando);
  const filas = lista ? (filtro.pago === "pendiente" ? filasPorVencer(lista.filas) : lista.filas) : [];

  const claveTramo = clave ?? "";
  const [tramos, setTramos] = React.useState<Record<string, number>>({});
  const tramo = tramos[claveTramo] ?? tramosVistos.get(claveTramo) ?? TRAMO;
  const hayMas = filas.length > tramo || Boolean(lista?.siguiente);
  const verMas = () => {
    tramosVistos.set(claveTramo, tramo + TRAMO);
    setTramos((t) => ({ ...t, [claveTramo]: tramo + TRAMO }));
  };
  // Lo que falta para llenar el tramo se pide acá («Por vencer» separa filas de cada página).
  const faltanFilas = filas.length < tramo && Boolean(lista?.siguiente) && !lista?.cargandoMas && !lista?.error;
  React.useEffect(() => {
    if (faltanFilas) cargarMas();
  }, [faltanFilas, cargarMas]);

  // Al volver de una ficha, la lista queda donde estaba: recién con sus filas hay alto para desplazarse.
  const listaCompleta = !cargando && !faltanFilas;
  React.useLayoutEffect(() => {
    const y = listaCompleta ? tomarScrollAlumnos() : null;
    if (y !== null) window.scrollTo(0, y);
  }, [listaCompleta]);

  // Los dolores ya viajan en `sync_studio`: acá no se piden.
  const dolorSync = useInicioStudioSync((s) => (s.userId === userId ? s.dolorActivo : null)) as DolorActivo[] | null;
  const molestias = molestiasActivasCache.leer(userId) ?? dolorSync ?? [];

  const contexto: ContextoColumnasAlumnos = {
    alumnoActividades: [],
    contrataciones: [],
    planes: [],
    planesMembresia: [],
    molestias,
    esModoReal: true,
    // Sin permiso de montos la base manda la cuota en null.
    puedeVerCuota: (alumno) => cuotaDeServidor(alumno) !== null,
    resolverEstadoCuota: cuotaDeServidor,
    planActivoDe: (alumno) => (alumno as Perfil & { plan_activo?: { id: string; nombre: string } | null }).plan_activo,
    abrirFicha,
    adelantarFicha: (id) => adelantarFichaAlumno(id, Date.now(), filas.slice(0, tramo).map((f) => f.id)),
    abrirChat: (id) => useCoachStudioStore.getState().openChatForAlumno(id),
    testIdCuota: "gestion-cuota",
    testIdUltimoEntreno: "gestion-ultimo-entreno",
  };
  const cuentasPago: Record<PagoGestion, number | undefined> = {
    al_dia: conteo?.al_dia,
    pendiente: cuentaPorVencer(conteo),
    debe: conteo?.debe,
  };
  const total = filtro.pago ? cuentasPago[filtro.pago] : conteo?.todos;
  const hayFiltros = Boolean(filtro.q || filtro.pago || filtro.modalidad);
  const filtrosEnHoja = (filtro.modalidad ? 1 : 0) + (filtro.pago ? 1 : 0);

  const errorCarga = (
    <ErrorSeccion
      forma={filas.length > 0 ? "aviso" : "bloque"}
      className={filas.length > 0 ? "m-4 w-auto" : undefined}
      titulo="No pudimos cargar los alumnos"
      onReintentar={filas.length > 0 && lista?.siguiente ? cargarMas : cargarPrimera}
      reintentando={cargando || Boolean(lista?.cargandoMas)}
      data-testid="gestion-error"
      testIdReintentar="btn-reintentar-gestion"
    />
  );

  // Lo mismo en escritorio y en el celular; cambia solo dónde va (GOZS-1741).
  const buscador = (
    <StudioInput
      busqueda
      value={busqueda}
      onValueChange={setBusqueda}
      placeholder="Buscar por nombre, correo o rutina"
      aria-label="Buscar alumnos"
      className="w-full"
      data-testid="gestion-buscar"
    />
  );
  const pestanasEstado = (
    <StudioTabs<EstadoGestion>
      value={filtro.estado}
      onChange={(estado) => aplicar({ estado })}
      aria-label="Estado de los alumnos"
      data-testid="gestion-pestanas-estado"
      size={esMovil ? undefined : "sm"}
      options={[
        { value: "activos", label: "Activos", testId: "gestion-tab-activos", badge: <Cuenta n={conteo?.activos} /> },
        { value: "inactivos", label: "Inactivos", testId: "gestion-tab-inactivos", badge: <Cuenta n={conteo?.inactivos} /> },
        { value: "bajas", label: "Bajas", testId: "gestion-tab-bajas", badge: <Cuenta n={conteo?.baja} /> },
      ]}
    />
  );
  const gruposFiltro = (
    <>
      <GrupoFiltro
        rotulo="Modalidad"
        etiqueta="Filtrar por modalidad"
        testId="gestion-modalidad"
        opciones={MODALIDADES}
        valor={filtro.modalidad}
        onCambio={(modalidad) => aplicar({ modalidad })}
      />
      {veFinanzas && (
        <GrupoFiltro
          rotulo="Cuota"
          etiqueta="Filtrar por estado de pago"
          testId="gestion-pago"
          opciones={PAGOS}
          cuentas={cuentasPago}
          valor={filtro.pago}
          onCambio={(pago) => aplicar({ pago })}
        />
      )}
    </>
  );
  const notaInactivos =
    filtro.estado === "inactivos" ? (
      <p className="text-xs text-muted-foreground">Sin entrenar hace 7 días o más, o sin membresía activa.</p>
    ) : null;
  const tituloVacio = hayFiltros ? "Sin alumnos con estos filtros" : vacio(filtro.estado);
  const descripcionVacio = hayFiltros ? "Probá quitando algún filtro." : undefined;
  const accionVacio = hayFiltros ? (
    <StudioButton variant="outline" size="sm" onClick={() => aplicar({ q: "", pago: null, modalidad: null })}>
      Quitar filtros
    </StudioButton>
  ) : undefined;
  const verMasBoton =
    hayMas && !lista?.error ? (
      <StudioButton
        variant="outline"
        size="sm"
        onClick={verMas}
        disabled={Boolean(lista?.cargandoMas)}
        aria-busy={lista?.cargandoMas || undefined}
        data-testid="gestion-cargar-mas"
      >
        {lista?.cargandoMas ? "Cargando alumnos…" : "Ver más alumnos"}
      </StudioButton>
    ) : undefined;

  const resumenCuentas = conteo
    ? [
        contar(conteo.activos, "activo", "activos"),
        conteo.inactivos === undefined ? null : contar(conteo.inactivos, "inactivo", "inactivos"),
        contar(conteo.baja, "baja", "bajas"),
      ]
        .filter(Boolean)
        .join(" · ")
    : null;
  // GOZS-1740: en el celular el resumen va debajo del título de la cabecera, no como subtítulo aparte.
  usePublicarResumenSeccion("alumnos", resumenCuentas);

  return (
    <section className="space-y-6" data-testid="gestion-alumnos">
      <PageHeader
        title="Alumnos"
        className="s-pag-cab--compacta"
        description={
          resumenCuentas ? (
            <span className="tabular-nums" data-testid="gestion-cuentas">
              {resumenCuentas}
            </span>
          ) : (
            DESCRIPCION_ALUMNOS
          )
        }
        actions={
          // GOZS-1740: en el celular, pastilla flotante abajo a la derecha.
          <div className="s-accion-flotante">
            <StudioButton
              variant="default"
              onClick={() => setAltaAbierta(true)}
              title="Dar de alta a un nuevo alumno al instante"
              data-testid="gestion-alta-alumno"
            >
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Alta de alumno
            </StudioButton>
          </div>
        }
      />
    {esMovil ? (
      <Card className="min-w-0 p-0" data-testid="gestion-movil">
        <div className="s-alumnos-barra">
          <div className="s-alumnos-barra__buscar">
            {buscador}
            <span className="s-alumnos-barra__filtros">
              <StudioIconButton
                variant="outline"
                aria-label={filtrosEnHoja > 0 ? `Filtros, ${contar(filtrosEnHoja, "activo", "activos")}` : "Filtros"}
                aria-haspopup="dialog"
                aria-expanded={filtrosAbiertos}
                onClick={() => setFiltrosAbiertos(true)}
                data-testid="gestion-filtros-abrir"
              >
                <IconoFiltros className="s-ic s-ic-20" aria-hidden="true" />
              </StudioIconButton>
              {filtrosEnHoja > 0 && (
                <span className="s-alumnos-barra__cuenta tabular-nums" aria-hidden="true" data-testid="gestion-filtros-activos">
                  {filtrosEnHoja}
                </span>
              )}
            </span>
          </div>
          {pestanasEstado}
          {notaInactivos}
        </div>
        <ListaAlumnosMovil
          filas={filas}
          tramo={tramo}
          total={total}
          cargando={cargando}
          error={lista?.error && filas.length === 0 ? errorCarga : undefined}
          emptyTitle={tituloVacio}
          emptyDescription={descripcionVacio}
          emptyAction={accionVacio}
          accion={verMasBoton}
          abrirFicha={abrirFicha}
          adelantarFicha={contexto.adelantarFicha}
        />
        {lista?.error && filas.length > 0 && errorCarga}
        <Sheet open={filtrosAbiertos} onOpenChange={setFiltrosAbiertos}>
          <SheetContent side="right" layout="sections" className="s-alumnos-hoja-panel" aria-labelledby="gestion-filtros-titulo" data-testid="gestion-filtros-hoja">
            <SheetHeader>
              <SheetTitle id="gestion-filtros-titulo">Filtros</SheetTitle>
            </SheetHeader>
            <SheetBody className="s-alumnos-hoja">{gruposFiltro}</SheetBody>
            <SheetFooter>
              <StudioButton
                variant="outline"
                onClick={() => aplicar({ pago: null, modalidad: null })}
                disabled={filtrosEnHoja === 0}
                data-testid="gestion-filtros-limpiar"
              >
                Limpiar
              </StudioButton>
              <StudioButton onClick={() => setFiltrosAbiertos(false)} data-testid="gestion-filtros-ver">
                {total === undefined ? "Ver alumnos" : `Ver ${contar(total, "alumno", "alumnos")}`}
              </StudioButton>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </Card>
    ) : (
    <Card className="min-w-0 p-0">
      <Toolbar
        search={buscador}
        end={pestanasEstado}
      />
      <Toolbar className="s-dir-filtros border-b border-border pt-0">
        {gruposFiltro}
        {notaInactivos}
      </Toolbar>

      <div className="w-full min-w-0 max-w-full overflow-x-auto">
        <TablaAlumnos
          filas={filas}
          contexto={contexto}
          tramo={tramo}
          total={total}
          rowTestId={(row) => `gestion-fila-${row.id}`}
          tableTestId="gestion-tabla"
          cargando={cargando}
          error={lista?.error && filas.length === 0 ? errorCarga : undefined}
          emptyTitle={tituloVacio}
          emptyDescription={descripcionVacio}
          emptyAction={accionVacio}
          accion={verMasBoton}
        />
        {lista?.error && filas.length > 0 && errorCarga}
      </div>
    </Card>
    )}
      {altaAbierta && (
        <InviteStudentModal
          isOpen
          onClose={() => setAltaAbierta(false)}
          puedeAltaAuxiliar={rol === "ADMIN"}
          puedeRegistrarCobro={veFinanzas && puedeOperarFinanzas(rol)}
          onInvited={() => useCoachStudioStore.getState().sincronizarStudio({ forzar: true })}
          // Pasos del resultado que se resuelven en la ficha (rutina y pago): el alta ya se cerró.
          onAbrirFicha={(alumnoId) => {
            anotarOrigenFicha();
            router.push(rutaFichaAlumno(alumnoId), { transitionTypes: [TIPO_FICHA_ENTRA] });
          }}
        />
      )}
    </section>
  );
}

const contar = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** Fichas de un filtro con su rótulo; volver a tocar la elegida la quita. */
function GrupoFiltro<T extends string>({
  rotulo,
  etiqueta,
  testId,
  opciones,
  cuentas,
  valor,
  onCambio,
}: {
  rotulo: string;
  etiqueta: string;
  testId: string;
  opciones: ReadonlyArray<{ id: T; label: string }>;
  cuentas?: Record<T, number | undefined>;
  valor: T | null;
  onCambio: (valor: T | null) => void;
}) {
  return (
    <div className="s-filtros-grupo">
      <span className="s-filtros-grupo__rotulo" aria-hidden="true">
        {rotulo}
      </span>
      <FilterBar
        aria-label={etiqueta}
        className="flex-wrap"
        value={valor}
        onChange={(v) => onCambio(v === valor ? null : v)}
        options={opciones.map((o) => ({ value: o.id, label: o.label, count: cuentas?.[o.id], "data-testid": `${testId}-${o.id}` }))}
      />
    </div>
  );
}

function vacio(estado: EstadoGestion): string {
  if (estado === "bajas") return "Nadie de baja";
  if (estado === "inactivos") return "Nadie inactivo";
  return "No tenés alumnos activos";
}

/** Deslizadores: el ícono de filtros de la maqueta `alumnos-B`. */
function IconoFiltros(props: IconProps) {
  return (
    <BaseIcon {...props}>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" />
    </BaseIcon>
  );
}

function Cuenta({ n }: { n: number | undefined }) {
  if (n === undefined) return null;
  return <span className="text-subtle-foreground tabular-nums">{n}</span>;
}
