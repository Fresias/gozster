"use client";

import * as React from "react";
import { DescriptionList, DescriptionItem, DescriptionTotal } from "@/components/ui/description-list";
import { Timeline, TimelineItem, TimelineChange } from "@/components/ui/timeline";
import { Progress, ProgressRing } from "@/components/ui/progress";
import { Stepper } from "@/components/ui/stepper";
import { NumberField } from "@/components/ui/number-field";
import { Combobox } from "@/components/ui/combobox";
import { OptionCardGroup, OptionCard } from "@/components/ui/option-card";
import { SettingRow } from "@/components/ui/setting-row";
import { CopyField } from "@/components/ui/copy-field";
import { ButtonGroup, ButtonGroupItem } from "@/components/ui/button-group";
import { ActionBar } from "@/components/ui/action-bar";
import { ListRow } from "@/components/ui/list-row";
import { VideoFrame } from "@/components/ui/video-frame";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { KpiCard } from "@/components/ui/kpi-card";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from "@/components/ui/table";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogBody, DialogFooter, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { Calendar as Bell, Calendar as Icono } from "@/components/ui/icons";

const H = ({ children }: { children: React.ReactNode }) => <h2 className="s-t-label" style={{ margin: "24px 0 8px" }}>{children}</h2>;

export function MuestraComponentes() {
  const [vista, setVista] = React.useState("semana");
  const [panel, setPanel] = React.useState(false);
  const [dlg, setDlg] = React.useState(false);
  const [plan, setPlan] = React.useState("mensual");
  return (
    <div style={{ padding: 16, maxWidth: 1180, margin: "0 auto" }}>
      <H>Existentes: botones, fichas, avisos</H>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
        <Button>Primario</Button><Button variant="secondary">Secundario</Button><Button variant="outline">Contorno</Button>
        <Button variant="ghost">Fantasma</Button><Button variant="destructive">Peligro</Button><Button variant="destructive-soft">Peligro suave</Button>
        <Button variant="link">Enlace</Button><Button size="sm">Chico</Button><Button size="lg">Grande</Button><Button size="touch">Touch</Button>
        <Button loading>Guardando</Button><Button disabled>Deshabilitado</Button><Button size="icon" variant="outline" aria-label="Avisos"><Bell className="s-ic s-ic-20" /></Button>
        <Badge>Neutra</Badge><Badge variant="success">Al día</Badge><Badge variant="warning">Por vencer</Badge><Badge variant="destructive">Vencida</Badge><Badge variant="outline">Feriado</Badge>
        <StatusBadge variant="success">Activo</StatusBadge>
        <Avatar size="sm"><AvatarFallback>LG</AvatarFallback></Avatar><Avatar size="md"><AvatarFallback>LG</AvatarFallback></Avatar><Avatar size="lg"><AvatarFallback>LG</AvatarFallback></Avatar>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 12, marginTop: 12 }}>
        <Alert variant="warning"><AlertTitle>Apto físico por vencer</AlertTitle><AlertDescription>Vence el 12 de diciembre.</AlertDescription></Alert>
        <Alert variant="destructive"><AlertTitle>Cuota vencida</AlertTitle><AlertDescription>Hace 9 días.</AlertDescription></Alert>
        <Alert variant="success"><AlertTitle>Pago registrado</AlertTitle><AlertDescription>Recibo interno 0042.</AlertDescription></Alert>
        <Alert><AlertDescription>Sin restricciones cargadas.</AlertDescription></Alert>
      </div>
      <H>Existentes: indicadores, pestañas, tabla</H>
      <div className="s-grilla-kpi">
        <KpiCard label="Cobrado" periodo="dic" value="$800.000" subtitle="6 cuotas" />
        <KpiCard label="Vencido" value="$120.000" tone="danger" subtitle="6 alumnos" onClick={() => {}} />
        <KpiCard label="Sin rutina" value="4" compact />
        <Card><div className="s-card__cuerpo"><Skeleton shape="title" /><Skeleton shape="metric" style={{ marginTop: 8 }} /><Skeleton shape="text" style={{ marginTop: 8 }} /></div></Card>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center", marginTop: 16 }}>
        <Segmented value={vista} onChange={setVista} data-testid="vista" options={[{ value: "dia", label: "Día" }, { value: "semana", label: "Semana" }, { value: "mes", label: "Mes" }]} />
        <ButtonGroup><ButtonGroupItem>Anterior</ButtonGroupItem><ButtonGroupItem>Hoy</ButtonGroupItem><ButtonGroupItem>Siguiente</ButtonGroupItem></ButtonGroup>
        <Button variant="outline" onClick={() => setPanel(true)} data-testid="abre-panel">Abrir panel</Button>
        <Button variant="outline" onClick={() => setDlg(true)} data-testid="abre-dlg">Abrir diálogo por secciones</Button>
        <DropdownMenu>
          <DropdownMenuTrigger data-testid="abre-menu" className="s-btn s-btn--contorno">Menú</DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuLabel>Rutina</DropdownMenuLabel><DropdownMenuItem>Duplicar</DropdownMenuItem><DropdownMenuCheckboxItem checked>Compartida</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator /><DropdownMenuItem variant="destructive">Archivar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Tooltip open><TooltipTrigger>con ayuda</TooltipTrigger><TooltipContent side="bottom">Texto de ayuda</TooltipContent></Tooltip>
      </div>
      <Tabs defaultValue="a" style={{ marginTop: 16 }}>
        <TabsList><TabsTrigger value="a">Rutinas y plantillas</TabsTrigger><TabsTrigger value="b">Ejercicios</TabsTrigger></TabsList>
        <TabsContent value="a">
          <Card>
            <Table stacked>
              <TableHeader><TableRow><TableHead>Alumno</TableHead><TableHead>Plan</TableHead><TableHead className="s-num">Monto</TableHead></TableRow></TableHeader>
              <TableBody>
                <TableRow><TableCell className="s-tabla__principal">Lucas Giménez</TableCell><TableCell data-rot="Plan">Funcional 3×</TableCell><TableCell data-rot="Monto" className="s-num">$45.000</TableCell></TableRow>
                <TableRow><TableCell className="s-tabla__principal">Cecilia Godoy</TableCell><TableCell data-rot="Plan">Rutina online</TableCell><TableCell data-rot="Monto" className="s-num">$30.000</TableCell></TableRow>
              </TableBody>
            </Table>
          </Card>
        </TabsContent>
        <TabsContent value="b"><EmptyState title="Sin ejercicios" description="Cargá el primero." size="compact" /></TabsContent>
      </Tabs>

      <H>Nuevos: datos y proceso</H>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 16 }}>
        <Card><div className="s-card__cuerpo">
          <DescriptionList>
            <DescriptionItem label="Plan">Funcional 3×</DescriptionItem>
            <DescriptionItem label="Arancel" numeric previous="$40.000">$45.000</DescriptionItem>
            <DescriptionTotal label="Total">$45.000</DescriptionTotal>
          </DescriptionList>
          <DescriptionList variant="tiles" columns={3} style={{ marginTop: 16 }}>
            <DescriptionItem label="Sesiones" numeric>12</DescriptionItem><DescriptionItem label="Adherencia" numeric>86 %</DescriptionItem><DescriptionItem label="1RM sentadilla" numeric>120 kg</DescriptionItem>
          </DescriptionList>
        </div></Card>
        <Card><div className="s-card__cuerpo">
          <Timeline>
            <TimelineItem title="Pago registrado" when="Hoy, 10:42" tone="success" description="Recibo interno 0042" />
            <TimelineItem title="Cambio de arancel" when="3 dic"><TimelineChange from="$40.000" to="$45.000" scope="Funcional" /></TimelineItem>
            <TimelineItem title="Cuota vencida" when="28 nov" tone="error" />
          </Timeline>
        </div></Card>
        <Card><div className="s-card__cuerpo" style={{ display: "grid", gap: 12 }}>
          <Stepper current="datos" steps={[{ id: "alumno", label: "Alumno", status: "done" }, { id: "datos", label: "Membresía", status: "current" }, { id: "salud", label: "Salud", status: "incomplete" }, { id: "fin", label: "Confirmar" }]} />
          <Stepper orientation="vertical" aria-label="Próximos pasos" current="acceso" steps={[{ id: "cuenta", label: "Cuenta creada", status: "done", detail: "Hoy" }, { id: "acceso", label: "Compartir el acceso", status: "current", detail: "WhatsApp o copiar", content: <p className="s-t-sec">Lo que se abre en el paso actual mide lo que necesita.</p> }, { id: "rutina", label: "Asignar una rutina", detail: "Sin rutina" }, { id: "cuestionario", label: "Pedir el cuestionario", status: "skipped", detail: "Para después" }]} />
          <Progress value={62} valueText="62 %" /><Progress value={90} tone="warning" valueText="90 %" />
          <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
            <ProgressRing value={75} showValue /><ProgressRing value={40} size="lg" tone="error" showValue />
          </div>
        </div></Card>
      </div>
      <H>Nuevos: formularios y apoyo</H>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 300px), 1fr))", gap: 16 }}>
        <Card><div className="s-card__cuerpo" style={{ display: "grid", gap: 12 }}>
          <OptionCardGroup columns={2}>
            <OptionCard name="plan" value="mensual" title="Mensual" description="$45.000 por mes" checked={plan === "mensual"} onChange={() => setPlan("mensual")} />
            <OptionCard name="plan" value="trimestral" title="Trimestral" description="10 % de descuento" checked={plan === "trimestral"} onChange={() => setPlan("trimestral")} />
          </OptionCardGroup>
          <SettingRow title="Recordatorios por WhatsApp" description="Un día antes de cada clase" icon={Icono} defaultChecked />
          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <NumberField defaultValue="80" unit="kg" steppers aria-label="Peso" /><NumberField defaultValue="8" align="end" aria-label="Repeticiones" />
          </div>
          <Combobox options={[{ value: "1", label: "Sentadilla", secondary: "Piernas" }, { value: "2", label: "Press banca", secondary: "Pecho" }]} placeholder="Elegir ejercicio" defaultOpen data-testid="combo" />
        </div></Card>
        <Card><div className="s-card__cuerpo" style={{ display: "grid", gap: 12 }}>
          <CopyField value="https://gozster.app/invitacion/abc123" />
          <ListRow title="Lucas Giménez" detail="Rutina online" meta="Ayer" chevron />
          <ListRow title="Cecilia Godoy" detail="Funcional 3×" meta="Hoy" selected chevron />
          <VideoFrame empty emptyText="Sin video de técnica" />
          <ActionBar message="Cambios sin guardar"><Button variant="secondary">Descartar</Button><Button>Guardar</Button></ActionBar>
        </div></Card>
      </div>

      <Sheet open={panel} onOpenChange={setPanel}>
        <SheetContent data-testid="panel">
          <SheetHeader><SheetTitle>Detalle de la clase</SheetTitle><SheetDescription>Funcional · lunes 18:00</SheetDescription></SheetHeader>
          <p>Cupos: 8 de 12</p>
          <SheetFooter><Button variant="secondary" onClick={() => setPanel(false)}>Cerrar</Button><Button>Guardar</Button></SheetFooter>
        </SheetContent>
      </Sheet>
      <Dialog open={dlg} onOpenChange={setDlg}>
        <DialogContent layout="sections" data-testid="dlg">
          <DialogHeader><DialogTitle>Registrar pago</DialogTitle><DialogDescription>Lucas Giménez · cuota de diciembre</DialogDescription></DialogHeader>
          <DialogBody><p>Monto: $45.000</p><p>Medio: transferencia</p></DialogBody>
          <DialogFooter><Button variant="secondary" onClick={() => setDlg(false)}>Cancelar</Button><Button>Registrar</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
