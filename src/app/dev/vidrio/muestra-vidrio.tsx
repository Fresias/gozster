"use client";

import * as React from "react";
import {
  ProveedorVidrio,
  StudioButton,
  StudioInput,
  StudioKpi,
  StudioMenu,
  StudioMenuCheckboxItem,
  StudioMenuContent,
  StudioMenuItem,
  StudioMenuLabel,
  StudioMenuSeparator,
  StudioMenuTrigger,
  StudioRowActions,
  StudioSearch,
  StudioSelect,
  StudioTabs,
  StudioToaster,
} from "@/components/coach/glass";
import { Calendar, Check, Filter, Pencil, Plus, Timer, Trash2, User, Users } from "@/components/ui/icons";
import { SearchInput } from "@/components/ui/search-input";
import { toast } from "@/components/ui/toast";

type Periodo = "semana" | "mes" | "trimestre";

const FILAS = ["Fila uno", "Fila dos", "Fila tres"] as const;

function Bloque({ id, titulo, children }: { id: string; titulo: string; children: React.ReactNode }) {
  return (
    <section data-testid={`bloque-${id}`} style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
      <h2 className="s-t-label">{titulo}</h2>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>{children}</div>
    </section>
  );
}

export function MuestraVidrio({ vidrio, noche }: { vidrio: boolean; noche: boolean }) {
  const [periodo, setPeriodo] = React.useState<Periodo>("mes");
  const [lista, setLista] = React.useState<string | null>("alumnos");
  const [texto, setTexto] = React.useState("");
  const [busca, setBusca] = React.useState("");
  const [funcional, setFuncional] = React.useState(true);
  const [fuerza, setFuerza] = React.useState(false);
  const [ultima, setUltima] = React.useState("ninguna");

  // En Studio el tema es la clase `dark` de <html>: acá se respeta para que el vidrio lo lea igual.
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", noche);
    return () => document.documentElement.classList.remove("dark");
  }, [noche]);

  return (
    <ProveedorVidrio activo={vidrio}>
      <div
        className="theme-studio"
        data-v3=""
        data-motion="base"
        data-glass={vidrio ? "on" : "off"}
        data-testid="muestra-vidrio"
        style={{ minHeight: "100vh", padding: 24, display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 28, alignContent: "start" }}
      >
        <h1 className="s-t-label">
          Vidrio {vidrio ? "prendido" : "apagado"} · {noche ? "noche" : "día"} · última acción:{" "}
          <span data-testid="ultima-accion">{ultima}</span>
        </h1>

        <Bloque id="botones" titulo="StudioButton">
          <StudioButton data-testid="boton-tinta" onClick={() => setUltima("principal")}>
            <Plus className="s-ic s-ic-16" />
            Acción principal
          </StudioButton>
          <StudioButton variant="outline">Contorno</StudioButton>
          <StudioButton variant="secondary">Secundario</StudioButton>
          <StudioButton variant="destructive">Dar de baja</StudioButton>
          <StudioButton variant="destructive-soft">Peligro suave</StudioButton>
          <StudioButton variant="ghost">Fantasma</StudioButton>
          <StudioButton variant="link">Enlace</StudioButton>
          <StudioButton size="sm" variant="outline">
            Chico
          </StudioButton>
          <StudioButton size="icon" variant="outline" aria-label="Filtrar">
            <Filter className="s-ic s-ic-16" />
          </StudioButton>
          <StudioButton loading>Guardando</StudioButton>
          <StudioButton disabled>Deshabilitado</StudioButton>
        </Bloque>

        <Bloque id="pestanas" titulo="StudioTabs">
          <StudioTabs<Periodo>
            aria-label="Período"
            data-testid="pestanas-periodo"
            value={periodo}
            onChange={setPeriodo}
            options={[
              { value: "semana", label: "Semana" },
              { value: "mes", label: "Mes", badge: 7 },
              { value: "trimestre", label: "Trimestre" },
            ]}
          />
          <span className="s-t-label" data-testid="periodo-elegido">
            {periodo}
          </span>
        </Bloque>

        <section data-testid="bloque-indicadores" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10 }}>
          <h2 className="s-t-label">StudioKpi (uno solo de tinta por fila)</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, maxWidth: 1080 }}>
            <StudioKpi
              destacado
              testId="kpi-tinta"
              label="Indicador destacado"
              periodo="Este mes"
              value={86}
              subtitle="Doce más que el mes pasado"
            />
            <StudioKpi testId="kpi-superficie" label="Indicador común" periodo="Hoy" value={14} subtitle="Sin cambios" />
            <StudioKpi testId="kpi-peligro" label="Con la cifra en alerta" value={3} tone="danger" subtitle="Requiere atención" />
            <StudioKpi
              testId="kpi-accion"
              label="Con acción"
              value="72 %"
              subtitle="Se abre al elegirlo"
              onClick={() => setUltima("indicador")}
            />
          </div>
        </section>

        <Bloque id="menu" titulo="StudioMenu">
          <StudioMenu>
            <StudioMenuTrigger data-testid="menu-disparador">Actividad</StudioMenuTrigger>
            <StudioMenuContent data-testid="menu-contenido">
              <StudioMenuLabel>Mostrar</StudioMenuLabel>
              <StudioMenuCheckboxItem checked={funcional} onCheckedChange={setFuncional}>
                Funcional
              </StudioMenuCheckboxItem>
              <StudioMenuCheckboxItem checked={fuerza} onCheckedChange={setFuerza}>
                Fuerza
              </StudioMenuCheckboxItem>
              <StudioMenuSeparator />
              <StudioMenuItem data-testid="menu-item-todas" onSelect={() => setUltima("mostrar todas")}>
                Mostrar todas
              </StudioMenuItem>
              <StudioMenuItem variant="destructive" onSelect={() => setUltima("quitar filtros")}>
                Quitar filtros
              </StudioMenuItem>
            </StudioMenuContent>
          </StudioMenu>
          <StudioMenu>
            <StudioMenuTrigger forma="icono" aria-label="Más opciones" data-testid="menu-icono">
              <Filter className="s-ic s-ic-16" />
            </StudioMenuTrigger>
            <StudioMenuContent>
              <StudioMenuItem onSelect={() => setUltima("opción uno")}>Opción uno</StudioMenuItem>
              <StudioMenuItem onSelect={() => setUltima("opción dos")}>Opción dos</StudioMenuItem>
            </StudioMenuContent>
          </StudioMenu>
        </Bloque>

        <Bloque id="campos" titulo="StudioSelect · StudioInput">
          <div style={{ width: 180 }}>
            <StudioSelect
              aria-label="Qué lista ver"
              data-testid="selector-lista"
              value={lista}
              onValueChange={setLista}
              options={[
                { value: "alumnos", label: "Alumnos" },
                { value: "grupos", label: "Grupos" },
                { value: "archivados", label: "Archivados" },
              ]}
            />
          </div>
          <div style={{ width: 220 }}>
            <StudioInput aria-label="Nombre" placeholder="Nombre" data-testid="campo-texto" value={texto} onValueChange={setTexto} />
          </div>
          <div style={{ width: 240 }}>
            <StudioInput
              busqueda
              aria-label="Buscar en la lista"
              placeholder="Buscar en la lista"
              data-testid="campo-busqueda"
              value={busca}
              onValueChange={setBusca}
            />
          </div>
        </Bloque>

        <Bloque id="buscador" titulo="StudioSearch (barra superior)">
          <StudioSearch
            label="Buscar"
            placeholder="Buscar alumno o rutina…"
            className="w-full max-w-[360px]"
            empty="Nada coincide"
            onAction={(item) => setUltima(`buscador: ${item.label}`)}
            layers={[
              {
                value: "alumnos",
                label: "Alumnos",
                icon: <Users className="s-ic s-ic-16" />,
                items: [
                  { value: "a1", label: "Alumno de muestra uno" },
                  { value: "a2", label: "Alumno de muestra dos" },
                ],
              },
              {
                value: "rutinas",
                label: "Rutinas",
                icon: <Calendar className="s-ic s-ic-16" />,
                items: [{ value: "r1", label: "Rutina de muestra" }],
              },
            ]}
          >
            <div style={{ width: "100%", maxWidth: 360 }}>
              <SearchInput aria-label="Buscar" placeholder="Buscar alumno o rutina…" />
            </div>
          </StudioSearch>
        </Bloque>

        <section data-testid="bloque-filas" style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 10, maxWidth: 560 }}>
          <h2 className="s-t-label">StudioRowActions (el vidrio se monta en la fila señalada o enfocada)</h2>
          <ul style={{ display: "grid", gap: 0, listStyle: "none", margin: 0, padding: 0 }}>
            {FILAS.map((fila, i) => (
              <li
                key={fila}
                data-testid={`fila-${i + 1}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  minHeight: 48,
                  padding: "0 12px",
                  borderBottom: "1px solid var(--s-border)",
                }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <User className="s-ic s-ic-16" />
                  {fila}
                </span>
                <StudioRowActions
                  aria-label={`Acciones para ${fila}`}
                  data-testid={`acciones-${i + 1}`}
                  siempre={i === 0}
                  acciones={[
                    {
                      id: "resolver",
                      etiqueta: "Resolver",
                      icono: <Check className="s-ic s-ic-16" />,
                      onSelect: () => {
                        setUltima(`resolver ${fila}`);
                        toast.success("Marcado como resuelto", {
                          action: { label: "Deshacer", onClick: () => setUltima(`deshacer ${fila}`) },
                        });
                      },
                    },
                    {
                      id: "posponer",
                      etiqueta: "Posponer",
                      icono: <Timer className="s-ic s-ic-16" />,
                      onSelect: () => setUltima(`posponer ${fila}`),
                    },
                  ]}
                  menu={[
                    {
                      id: "editar",
                      etiqueta: "Editar",
                      icono: <Pencil className="s-ic s-ic-16" />,
                      onSelect: () => setUltima(`editar ${fila}`),
                    },
                    {
                      id: "descartar",
                      etiqueta: "Descartar",
                      icono: <Trash2 className="s-ic s-ic-16" />,
                      destructiva: true,
                      onSelect: () => setUltima(`descartar ${fila}`),
                    },
                  ]}
                />
              </li>
            ))}
          </ul>
        </section>

        <Bloque id="avisos" titulo="StudioToaster (los avisos se lanzan con el toast() de siempre)">
          <StudioButton variant="outline" data-testid="aviso-neutro" onClick={() => toast("Cambios guardados")}>
            Aviso
          </StudioButton>
          <StudioButton variant="outline" data-testid="aviso-ok" onClick={() => toast.success("Rutina asignada")}>
            Aviso de éxito
          </StudioButton>
          <StudioButton variant="outline" data-testid="aviso-error" onClick={() => toast.error("No se pudo guardar")}>
            Aviso de error
          </StudioButton>
          <StudioButton
            variant="outline"
            data-testid="aviso-accion"
            onClick={() =>
              toast("Alerta descartada", { action: { label: "Deshacer", onClick: () => setUltima("deshacer aviso") } })
            }
          >
            Aviso con acción
          </StudioButton>
        </Bloque>

        <StudioToaster titulo="Avisos" data-testid="avisos" />
      </div>
    </ProveedorVidrio>
  );
}
