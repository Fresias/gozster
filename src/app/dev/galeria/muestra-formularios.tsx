"use client";

import * as React from "react";
import { IconButton } from "@/components/ui/icon-button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Radio } from "@/components/ui/radio";
import { Switch } from "@/components/ui/switch";
import { SearchInput } from "@/components/ui/search-input";
import { Chip, ChipButton } from "@/components/ui/chip";
import { Toaster, toast } from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/ui/page-header";
import { Toolbar, FilterBar, BulkActionsBar } from "@/components/ui/toolbar";
import { Pagination } from "@/components/ui/pagination";
import { Collapsible } from "@/components/ui/collapsible";
import { Button } from "@/components/ui/button";
import { Pencil, Plus, X, MoreHorizontal } from "@/components/ui/icons";

export function MuestraFormularios() {
  const [q, setQ] = React.useState("ana");
  const [filtro, setFiltro] = React.useState("todos");
  const [page, setPage] = React.useState(1);
  const [size, setSize] = React.useState(20);
  const [confirma, setConfirma] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [sel, setSel] = React.useState(2);
  const [warm, setWarm] = React.useState(true);
  return (
    <div className="s-pagina">
      <PageHeader
        data-testid="cab"
        title="Alumnos"
        description="40 activos, 4 con la cuota vencida"
        breadcrumbs={[{ label: "Inicio", href: "#" }, { label: "Alumnos" }]}
        context={<Chip variant="outline">Julio 2026</Chip>}
        actions={
          <>
            <Button variant="outline">
              <Pencil className="s-ic s-ic-16" />
              Editar
            </Button>
            <Button>
              <Plus className="s-ic s-ic-16" />
              Alta de alumno
            </Button>
            <IconButton variant="outline" aria-label="Más">
              <MoreHorizontal className="s-ic s-ic-16" />
            </IconButton>
          </>
        }
      />
      <section className="s-card">
        <Toolbar
          data-testid="barra"
          search={
            <SearchInput
              data-testid="buscar"
              placeholder="Buscar alumno"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onClear={() => setQ("")}
              shortcut="Ctrl K"
            />
          }
          end={
            <Button variant="outline" size="sm">
              Filtros
            </Button>
          }
        >
          <FilterBar
            data-testid="filtros"
            value={filtro}
            onChange={setFiltro}
            options={[
              { value: "todos", label: "Todos", count: 40 },
              { value: "al-dia", label: "Al día", count: 31 },
              { value: "vencidos", label: "Vencidos", count: 4 },
            ]}
          />
        </Toolbar>
        <div style={{ padding: 16, display: "grid", gap: 16, gridTemplateColumns: "1fr 1fr" }}>
          <Field label="Email" required help="Le llega la invitación a esta dirección.">
            <Input placeholder="alumno@email.com" data-testid="email" />
          </Field>
          <Field label="Arancel mensual" optional counter="6 / 12" help="En pesos.">
            <Input variant="numeric" defaultValue="45.000" />
          </Field>
          <Field label="Teléfono" error="Faltan dígitos. Formato: +54 9 11 5555 5555.">
            <Input defaultValue="11 5555" data-testid="tel" />
          </Field>
          <Field
            label="Actividad"
            pending
            help="Falta elegir la actividad."
            labelAccessory={<Switch aria-label="Solo activas" defaultChecked />}
          >
            <Select placeholder="Elegir" options={["Funcional", "Boxeo"]} data-testid="actividad" />
          </Field>
          <Field label="Nota" saved success="Se ve en la ficha.">
            <Textarea placeholder="Algo que el alumno deba saber" />
          </Field>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignContent: "start" }}>
            <Checkbox label="Funcional" defaultChecked data-testid="chk" />
            <Checkbox label="Boxeo" />
            <Radio name="r" label="2 veces" defaultChecked />
            <Radio name="r" label="3 veces" />
            <Switch label="Recordatorios" defaultChecked data-testid="sw" />
            <Input variant="title" defaultValue="Día 1 · Empuje" aria-label="Nombre del día" />
            <Input size="sm" placeholder="sm" />
            <Input size="lg" placeholder="lg" />
          </div>
        </div>
        <div style={{ padding: 16, display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          <Chip>Neutra</Chip>
          <Chip variant="success" dot>
            Al día
          </Chip>
          <Chip variant="warning" dot>
            Por vencer
          </Chip>
          <Chip variant="error" dot>
            Vencida
          </Chip>
          <Chip variant="ink">Superserie</Chip>
          <Chip variant="outline">Feriado</Chip>
          <Chip variant="key">F</Chip>
          <ChipButton pressed={warm} tone="warning" onClick={() => setWarm(!warm)} data-testid="warm">
            Warmup
          </ChipButton>
          <ChipButton pressed tone="error">
            Dropset
          </ChipButton>
          <ChipButton pressed removable>
            Boxeo
          </ChipButton>
          <ChipButton variant="add">Actividad</ChipButton>
          <IconButton size="sm" aria-label="sm">
            <X className="s-ic s-ic-16" />
          </IconButton>
          <IconButton aria-label="md" aria-pressed="true">
            <X className="s-ic s-ic-16" />
          </IconButton>
          <IconButton size="lg" variant="outline" aria-label="lg" data-testid="ib-lg">
            <X className="s-ic s-ic-20" />
          </IconButton>
          <IconButton shape="round" variant="outline" aria-label="redondo">
            <X className="s-ic s-ic-16" />
          </IconButton>
        </div>
        <Collapsible title="Salud" defaultOpen data-testid="salud">
          <div style={{ padding: "0 16px 16px" }}>
            Peso corporal: 78 kg <button data-testid="dentro-salud">foco</button>
          </div>
        </Collapsible>
        <Collapsible title="Membresía" data-testid="memb">
          <div style={{ padding: "0 16px 16px" }}>
            Plan: Rutina online <button data-testid="dentro-memb">foco</button>
          </div>
        </Collapsible>
        <Pagination
          data-testid="pag"
          page={page}
          pageSize={size}
          total={143}
          onPageChange={setPage}
          pageSizeOptions={[10, 20, 50]}
          onPageSizeChange={setSize}
        />
        <div style={{ padding: 16, display: "flex", gap: 8 }}>
          <Button
            data-testid="t-ok"
            onClick={() =>
              toast.success("Alumno dado de baja", {
                duration: 1200,
                action: {
                  label: "Deshacer",
                  onClick: () => {
                    /* sin efecto en la galería */
                  },
                  "data-testid": "deshacer",
                },
                "data-testid": "toast-ok",
              })
            }
          >
            Aviso ok
          </Button>
          <Button
            data-testid="t-err"
            variant="outline"
            onClick={() => toast.error("No se pudo guardar", { duration: 0, "data-testid": "toast-err" })}
          >
            Aviso error
          </Button>
          <Button
            data-testid="t-neu"
            variant="outline"
            onClick={() => toast("Copiado al portapapeles", { duration: 600, "data-testid": "toast-neu" })}
          >
            Aviso neutro
          </Button>
          <Button data-testid="abre-confirma" variant="destructive" onClick={() => setConfirma(true)}>
            Dar de baja
          </Button>
          <Button data-testid="sel" variant="outline" onClick={() => setSel(sel ? 0 : 2)}>
            Selección
          </Button>
        </div>
        <BulkActionsBar count={sel} onClear={() => setSel(0)} data-testid="masiva">
          <Button size="sm" variant="ghost">
            Escribirles
          </Button>
          <Button size="sm" variant="ghost">
            Asignar rutina
          </Button>
        </BulkActionsBar>
      </section>
      <ConfirmDialog
        data-testid="confirma"
        open={confirma}
        onOpenChange={setConfirma}
        destructive
        busy={busy}
        title="¿Dar de baja a Julián Paz?"
        description="Deja de ver su rutina y de aparecer en cobros. Su historial se conserva."
        confirmLabel="Dar de baja"
        onConfirm={() => setBusy(true)}
        onCancel={() => {
          setConfirma(false);
        }}
      />
      <Toaster data-testid="avisos" />
    </div>
  );
}
