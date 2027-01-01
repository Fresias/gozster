"use client";

import * as React from "react";
import { CargarMas } from "@/components/coach/cargar-mas";
import { ConfirmarDescarte, ConfirmacionStudio } from "@/components/coach/confirmaciones";
import { CuotaBadge } from "@/components/coach/cuota-badge";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import {
  StudioButton,
  StudioIconButton,
  StudioInput,
  StudioKpi,
  StudioMenu,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuSeparator,
  StudioMenuTrigger,
  StudioRowActions,
  StudioSelect,
  StudioTabs,
  StudioToaster,
  type EstadoBoton,
} from "@/components/coach/glass";
import { StudioAccordion } from "@/components/coach/glass/studio-accordion";
import { StudioBotonEstado } from "@/components/coach/glass/studio-boton-estado";
import { StudioTabsSeccion } from "@/components/coach/glass/studio-tabs-seccion";
import { PersonaFila } from "@/components/coach/persona-fila";
import { AgendaDia, AgendaMesDia } from "@/components/ui/agenda";
import { Badge } from "@/components/ui/badge";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import { Filter, Pencil, Plus, Trash2, Users } from "@/components/ui/icons";
import { PanelAncho, PanelAsa, PanelQuitar } from "@/components/ui/panel-controles";
import { FilterBar } from "@/components/ui/toolbar";
import { toast } from "@/components/ui/toast";
import { CUOTA, type EstadoCuota } from "@/lib/estado-cuota";
import { fechaCorta } from "@/lib/fechas-ar";
import { formatearDinero, formatearPorcentaje } from "@/lib/formato";

interface Fila {
  id: string;
  nombre: string;
  plan: string;
  cuota: EstadoCuota;
  vence: string;
  monto: number;
}

const FILAS: Fila[] = [
  { id: "1", nombre: "Lucas Giménez", plan: "Funcional 3×", cuota: "AL_DIA", vence: "2027-01-04", monto: 45_000 },
  { id: "2", nombre: "Cecilia Godoy", plan: "Rutina online", cuota: "POR_VENCER", vence: "2026-12-26", monto: 25_000 },
  { id: "3", nombre: "Abril Figueroa", plan: "Boxeo 2×", cuota: "VENCIDA", vence: "2026-12-10", monto: 38_500 },
];

const COLUMNAS: ColumnDef<Fila>[] = [
  { id: "nombre", accessorKey: "nombre", header: "Alumno", sortable: true, mobile: "title", cell: ({ row }) => <PersonaFila nombre={row.nombre} subtitulo={row.plan} /> },
  { id: "cuota", accessorKey: "cuota", header: "Cuota", mobile: "meta", cell: ({ row }) => <CuotaBadge estado={row.cuota} /> },
  { id: "vence", accessorKey: "vence", header: "Vence", sortable: true, mobile: "meta", cell: ({ row }) => fechaCorta(row.vence) },
  { id: "monto", accessorKey: "monto", header: "Arancel", className: "s-num", headerClassName: "s-num", mobile: "meta", cell: ({ row }) => formatearDinero(row.monto) },
];

const nada = () => {};

const ESTADOS_BOTON: { value: EstadoBoton; label: string }[] = [
  { value: "reposo", label: "Reposo" },
  { value: "curso", label: "En curso" },
  { value: "hecho", label: "Hecho" },
  { value: "error", label: "Error" },
];
const ROTULOS_INVITAR = { reposo: "Enviar invitación", curso: "Enviando…", hecho: "Enviada" };
const ROTULOS_ASIGNAR = { reposo: "Asignar rutina", curso: "Asignando…", hecho: "Asignada" };
const ANUNCIOS_INVITAR = { curso: "Enviando la invitación…", hecho: "Invitación enviada.", error: "No pudimos enviar la invitación." };

function Pieza({ nombre, children }: { nombre: string; children: React.ReactNode }) {
  return (
    <section data-testid={`pieza-${nombre}`} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
      <h2 className="s-t-label">{nombre}</h2>
      {children}
    </section>
  );
}

const enFila: React.CSSProperties = { display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" };
const enGrilla: React.CSSProperties = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))", gap: 16 };

/** Piezas propias de Studio, con sus estados: lo que arma cada pantalla de `/studio`. */
export function MuestraPiezas() {
  const [periodo, setPeriodo] = React.useState<"mes" | "trimestre">("mes");
  const [seccion, setSeccion] = React.useState<"rutinas" | "ejercicios">("rutinas");
  const [plan, setPlan] = React.useState<string | null>("todos");
  const [texto, setTexto] = React.useState("");
  const [confirma, setConfirma] = React.useState(false);
  const [descarta, setDescarta] = React.useState(false);
  const [estadoBoton, setEstadoBoton] = React.useState<EstadoBoton>("reposo");
  const [panelLevantado, setPanelLevantado] = React.useState(false);
  const [panelEntero, setPanelEntero] = React.useState(false);

  return (
    <div className="s-pagina">
      <Pieza nombre="StudioButton y StudioIconButton">
        <div style={enFila}>
          <StudioButton><Plus className="s-ic s-ic-16" />Principal</StudioButton>
          <StudioButton variant="outline">Contorno</StudioButton>
          <StudioButton variant="secondary">Secundario</StudioButton>
          <StudioButton variant="ghost">Fantasma</StudioButton>
          <StudioButton variant="destructive">Dar de baja</StudioButton>
          <StudioButton loading>Guardando…</StudioButton>
          <StudioButton disabled>Deshabilitado</StudioButton>
          <StudioButton plano variant="outline" size="sm">Plano (fila o tarjeta)</StudioButton>
          <StudioIconButton aria-label="Filtros"><Filter className="s-ic s-ic-16" /></StudioIconButton>
        </div>
      </Pieza>

      <Pieza nombre="StudioBotonEstado: reposo, en curso, hecho y error">
        <div style={enFila}>
          {ESTADOS_BOTON.map((e) => (
            <StudioBotonEstado key={e.value} estado={e.value} rotulos={ROTULOS_INVITAR} anuncios={ANUNCIOS_INVITAR} data-testid={`boton-estado-${e.value}`} />
          ))}
          {/* Quinto estado de la v10 (pieza 19): deshabilitado, por ejemplo sin conexión. */}
          <StudioBotonEstado estado="reposo" disabled rotulos={ROTULOS_INVITAR} data-testid="boton-estado-deshabilitado" />
        </div>
        <div style={enFila}>
          {ESTADOS_BOTON.map((e) => (
            <StudioBotonEstado key={e.value} plano variant="outline" size="sm" estado={e.value} rotulos={ROTULOS_ASIGNAR} />
          ))}
        </div>
        {/* En vivo: las pestañas cambian el estado; un clic en reposo o en error lo manda a «en curso» (el reintento). */}
        <div style={enFila}>
          <StudioTabs<EstadoBoton> aria-label="Estado del botón" value={estadoBoton} onChange={setEstadoBoton} options={ESTADOS_BOTON} />
          <StudioBotonEstado
            estado={estadoBoton}
            rotulos={ROTULOS_INVITAR}
            anuncios={ANUNCIOS_INVITAR}
            icono={<Plus className="s-ic s-ic-16" />}
            onClick={() => setEstadoBoton("curso")}
            data-testid="boton-estado-vivo"
          />
        </div>
      </Pieza>

      <Pieza nombre="StudioTabs, StudioTabsSeccion, StudioSelect, StudioInput y StudioMenu">
        <div style={enFila}>
          <StudioTabs<"mes" | "trimestre">
            aria-label="Período"
            value={periodo}
            onChange={setPeriodo}
            options={[{ value: "mes", label: "Diciembre" }, { value: "trimestre", label: "T4 2026" }]}
          />
          <StudioTabsSeccion<"rutinas" | "ejercicios">
            aria-label="Biblioteca"
            value={seccion}
            onChange={setSeccion}
            options={[{ value: "rutinas", label: "Rutinas", cuenta: 12 }, { value: "ejercicios", label: "Ejercicios" }]}
          />
          <StudioSelect
            aria-label="Plan"
            value={plan}
            onValueChange={setPlan}
            options={[{ value: "todos", label: "Todos los planes" }, { value: "funcional", label: "Funcional" }]}
          />
          <StudioInput busqueda aria-label="Buscar alumno" placeholder="Buscar alumno…" value={texto} onValueChange={setTexto} />
          <StudioMenu>
            <StudioMenuTrigger>Más acciones</StudioMenuTrigger>
            <StudioMenuContent>
              <StudioMenuItem onSelect={nada}>Duplicar</StudioMenuItem>
              <StudioMenuSeparator />
              <StudioMenuItem variant="destructive" onSelect={nada}>Archivar</StudioMenuItem>
            </StudioMenuContent>
          </StudioMenu>
        </div>
      </Pieza>

      <Pieza nombre="StudioKpi">
        <div className="s-grilla-kpi">
          <StudioKpi destacado label="Cobrado" periodo="dic" value={formatearDinero(800_000)} subtitle={`${formatearPorcentaje(80.4)} de lo facturado`} />
          <StudioKpi label="Vencido" value={formatearDinero(120_000)} tone="danger" subtitle="6 alumnos" onClick={nada} />
          <StudioKpi label="Sin rutina" value="4" subtitle="alumnos" />
          <StudioKpi compact label="Compacto" value="12" />
        </div>
      </Pieza>

      <Pieza nombre="CuotaBadge">
        <div style={enFila}>
          {(Object.keys(CUOTA) as EstadoCuota[]).map((estado) => <CuotaBadge key={estado} estado={estado} />)}
        </div>
      </Pieza>

      <Pieza nombre="PersonaFila">
        <div style={enGrilla}>
          <PersonaFila nombre="Lucas Giménez" subtitulo="Funcional 3×" />
          <PersonaFila nombre="Cecilia Godoy" size="sm" />
          <PersonaFila nombre="Abril Figueroa" subtitulo="Boxeo 2×" insignia={<Badge variant="outline">Apoyo</Badge>} size="lg" />
        </div>
      </Pieza>

      <Pieza nombre="FilterBar y DataTable: datos, cargando, vacío, filtro sin resultados y error">
        <FilterBar
          aria-label="Estado de la cuota"
          value="todos"
          onChange={nada}
          options={[{ value: "todos", label: "Todos", count: 3 }, { value: "vencida", label: "Vencida", count: 1 }]}
        />
        <DataTable columns={COLUMNAS} data={FILAS} showPagination={false} />
        <div style={enGrilla}>
          <DataTable columns={COLUMNAS} data={[]} cargando showPagination={false} />
          <DataTable columns={COLUMNAS} data={[]} showPagination={false} emptyTitle="Todavía no hay alumnos" emptyDescription="Sumá el primero con «Alta de alumno»." />
          <DataTable
            columns={COLUMNAS}
            data={[]}
            showPagination={false}
            emptyTitle="Ningún alumno con esos filtros"
            emptyDescription="Probá con otro estado."
            emptyAction={<StudioButton size="sm" variant="outline">Quitar filtros</StudioButton>}
          />
          <DataTable columns={COLUMNAS} data={[]} showPagination={false} error={<ErrorSeccion forma="bloque" titulo="No pudimos cargar los alumnos." onReintentar={nada} />} />
        </div>
      </Pieza>

      <Pieza nombre="ErrorSeccion y CargarMas">
        <ErrorSeccion titulo="No pudimos cargar las cuotas." onReintentar={nada} />
        <ErrorSeccion titulo="No pudimos cargar las cuotas." detalle={null} onReintentar={nada} reintentando onCerrar={nada} />
        <CargarMas que="alumnos" onCargar={nada} mostrando={{ visibles: 24, total: 120 }} />
        <CargarMas que="alumnos" onCargar={nada} cargando />
      </Pieza>

      <Pieza nombre="StudioRowActions y StudioAccordion">
        <StudioRowActions
          aria-label="Acciones para Lucas Giménez"
          nombres
          acciones={[
            { id: "pago", etiqueta: "Registrar pago", icono: <Plus className="s-ic s-ic-16" />, onSelect: nada, principal: true },
            { id: "editar", etiqueta: "Editar", icono: <Pencil className="s-ic s-ic-16" />, onSelect: nada },
          ]}
          menu={[{ id: "baja", etiqueta: "Dar de baja", icono: <Trash2 className="s-ic s-ic-16" />, destructiva: true, onSelect: nada }]}
        />
        <StudioAccordion
          aria-label="Detalle"
          defaultValue={["membresia"]}
          items={[
            { value: "membresia", trigger: "Membresía", content: <p className="s-t-body">Funcional 3×, vence el {fechaCorta("2027-01-04")}.</p> },
            { value: "salud", trigger: "Salud", content: <p className="s-t-body">Sin restricciones cargadas.</p> },
          ]}
        />
      </Pieza>

      <Pieza nombre="PanelAsa, PanelAncho y PanelQuitar">
        {/* Controles del encabezado de un panel que se reordena (la ficha en Personalizar). El de ancho solo se
            ve donde hay dos columnas (desde 960 px). */}
        <div style={enFila}>
          <PanelAsa aria-label="Arrastrar panel Rutina" levantado={panelLevantado} onClick={() => setPanelLevantado((v) => !v)} data-testid="panel-asa" />
          <PanelAncho aria-label="Panel Rutina a lo ancho" entero={panelEntero} onClick={() => setPanelEntero((v) => !v)} data-testid="panel-ancho" />
          <PanelQuitar aria-label="Quitar panel Rutina de la ficha" onClick={nada} data-testid="panel-quitar" />
          <span className="s-t-sec">
            {panelLevantado ? "Levantado" : "Apoyado"} · {panelEntero ? "entero (las dos columnas)" : "medio (su columna)"}
          </span>
        </div>
      </Pieza>

      <Pieza nombre="AgendaDia y AgendaMesDia">
        <div style={enFila}>
          <AgendaDia>lun 21</AgendaDia>
          <AgendaDia hoy>mié 23</AgendaDia>
          <AgendaDia seleccionado>jue 24</AgendaDia>
          <AgendaDia feriado>vie 25</AgendaDia>
          <AgendaMesDia hoy>23</AgendaMesDia>
          <AgendaMesDia feriado>25</AgendaMesDia>
          <AgendaMesDia fueraDelMes>1</AgendaMesDia>
        </div>
      </Pieza>

      <Pieza nombre="Confirmaciones y avisos">
        <div style={enFila}>
          <StudioButton variant="outline" data-testid="abre-confirmacion" onClick={() => setConfirma(true)}>Confirmar una baja</StudioButton>
          <StudioButton variant="outline" data-testid="abre-descarte" onClick={() => setDescarta(true)}>Descartar cambios</StudioButton>
          <StudioButton variant="outline" onClick={() => toast("Pago registrado.", { variant: "success" })}><Users className="s-ic s-ic-16" />Aviso de éxito</StudioButton>
          <StudioButton variant="outline" onClick={() => toast("No pudimos guardar el pago.", { variant: "error" })}>Aviso de error</StudioButton>
        </div>
      </Pieza>

      <ConfirmacionStudio
        open={confirma}
        onOpenChange={setConfirma}
        title="¿Dar de baja a Lucas Giménez?"
        description="Deja de ver su rutina. El historial se conserva."
        confirmLabel="Dar de baja"
        destructive
        onConfirm={() => setConfirma(false)}
      />
      <ConfirmarDescarte open={descarta} onSeguir={() => setDescarta(false)} onDescartar={() => setDescarta(false)} />
      <StudioToaster titulo="Avisos" />
    </div>
  );
}
