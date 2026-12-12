import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { DataTable, type ColumnDef } from "@/components/ui/data-table";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { KpiCard } from "@/components/ui/kpi-card";
import { Popover, PopoverContent } from "@/components/ui/popover";
import { Segmented } from "@/components/ui/segmented";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent } from "@/components/ui/tooltip";

/**
 * Studio v3 · Fase 1a: los componentes que ya existían en `src/components/ui/` emiten su clase
 * `s-*` (K0 h) y conservan las utilidades de antes, que siguen mandando fuera de
 * `.theme-studio[data-v3]` (athlete, ingreso, página pública). El aspecto dentro del ámbito se
 * comprueba en el navegador: tests/e2e/studio-v3-ventanas.e2e.ts y studio-v3-base.e2e.ts.
 */
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const clasesDe = (marcado: string, testid: string): string[] => {
  const m = marcado.match(new RegExp(`<[^>]*data-testid="${testid}"[^>]*>`));
  const c = m?.[0].match(/class="([^"]*)"/);
  return c ? c[1]!.split(/\s+/) : [];
};

describe("Studio v3 · Fase 1a · componentes existentes", () => {
  describe("Button (K1)", () => {
    it.each([
      ["default", "s-btn--primario", "bg-primary"],
      ["secondary", "s-btn--secundario", "bg-background"],
      ["outline", "s-btn--contorno", "bg-background"],
      ["ghost", "s-btn--fantasma", "bg-transparent"],
      ["destructive", "s-btn--peligro", "bg-destructive"],
      ["elevated", "s-btn--contorno", "bg-card"],
      ["destructive-soft", "s-btn--peligro-suave", "bg-danger-soft"],
      ["link", "s-btn--enlace", "underline"],
    ] as const)("variant=%s suma %s y conserva %s", (variant, v3, utilidad) => {
      const c = clasesDe(html(<Button variant={variant} data-testid="b">Guardar</Button>), "b");
      expect(c).toContain("s-btn");
      expect(c).toContain(v3);
      expect(c).toContain(utilidad);
    });

    it.each([
      ["default", null],
      ["sm", "s-btn--sm"],
      ["lg", "s-btn--lg"],
      ["touch", "s-btn--lg"],
      ["quick", "s-btn--lg"],
    ] as const)("size=%s → %s", (size, v3) => {
      const c = clasesDe(html(<Button size={size} data-testid="b">Guardar</Button>), "b");
      expect(c).toContain("s-btn");
      expect(c.filter((x) => x === "s-btn--sm" || x === "s-btn--lg")).toEqual(v3 ? [v3] : []);
    });

    it("size=icon es un botón de ícono (K2), no una píldora", () => {
      const c = clasesDe(html(<Button size="icon" variant="outline" aria-label="Cerrar" data-testid="b" />), "b");
      expect(c).toContain("s-icon-btn");
      expect(c).toContain("s-icon-btn--contorno");
      expect(c).not.toContain("s-btn");
    });

    it("loading marca aria-busy y deshabilita; done marca data-hecho; block ocupa el ancho", () => {
      const guardando = html(<Button loading data-testid="b">Guardar</Button>);
      expect(guardando).toContain('aria-busy="true"');
      expect(guardando).toMatch(/<button[^>]*\sdisabled=""/);
      expect(html(<Button done>Guardado</Button>)).toContain('data-hecho="true"');
      expect(clasesDe(html(<Button block data-testid="b">Seguir</Button>), "b")).toContain("s-btn--bloque");
      const reposo = html(<Button>Guardar</Button>);
      expect(reposo).not.toContain("aria-busy");
      expect(reposo).not.toContain("data-hecho");
    });

    it("sigue siendo type=button por defecto y deja pasar atributos nativos", () => {
      const m = html(<Button name="accion" value="x" form="f">Enviar</Button>);
      expect(m).toContain('type="button"');
      expect(m).toContain('name="accion"');
      expect(m).toContain('form="f"');
    });
  });

  describe("Card (K4)", () => {
    it("emite s-card y sus variantes por propiedad", () => {
      expect(clasesDe(html(<Card data-testid="c" />), "c")).toEqual(expect.arrayContaining(["s-card", "bg-card", "rounded-xl"]));
      expect(clasesDe(html(<Card variant="flat" data-testid="c" />), "c")).toContain("s-card--plana");
      expect(clasesDe(html(<Card variant="sunken" data-testid="c" />), "c")).toContain("s-card--hundida");
      expect(clasesDe(html(<Card selected data-testid="c" />), "c")).toContain("s-card--sel");
      expect(clasesDe(html(<Card interactive data-testid="c" />), "c")).toContain("s-card--accion");
    });
  });

  describe("Badge y StatusBadge (K7)", () => {
    it.each([
      ["default", null],
      ["secondary", null],
      ["neutral", null],
      ["info", null],
      ["outline", "s-chip--contorno"],
      ["success", "s-chip--ok"],
      ["warning", "s-chip--aviso"],
      ["destructive", "s-chip--error"],
      ["danger", "s-chip--error"],
    ] as const)("Badge variant=%s → %s", (variant, v3) => {
      const c = clasesDe(html(<Badge variant={variant} data-testid="x">Al día</Badge>), "x");
      expect(c).toContain("s-chip");
      expect(c.filter((k) => k.startsWith("s-chip--"))).toEqual(v3 ? [v3] : []);
    });

    it("StatusBadge emite s-chip con el rol y conserva su contenido en un span", () => {
      const m = html(<StatusBadge variant="warning" data-testid="x">Por vencer</StatusBadge>);
      expect(clasesDe(m, "x")).toEqual(expect.arrayContaining(["s-chip", "s-chip--aviso"]));
      expect(m).toContain("<span>Por vencer</span>");
    });
  });

  describe("Alert (K12)", () => {
    it.each([
      ["default", null],
      ["info", null],
      ["destructive", "s-aviso--error"],
      ["warning", "s-aviso--aviso"],
      ["success", "s-aviso--ok"],
    ] as const)("variant=%s → %s", (variant, v3) => {
      const c = clasesDe(html(<Alert variant={variant} data-testid="a">x</Alert>), "a");
      expect(c).toEqual(expect.arrayContaining(["s-aviso", "s-aviso--bloque"]));
      expect(c.filter((k) => /^s-aviso--(ok|aviso|error)$/.test(k))).toEqual(v3 ? [v3] : []);
    });

    it("título y descripción llevan su parte, y role=alert se puede cambiar por status", () => {
      const m = html(
        <Alert role="status">
          <AlertTitle>Apto vencido</AlertTitle>
          <AlertDescription>Venció el 3 de marzo.</AlertDescription>
        </Alert>,
      );
      expect(m).toContain("s-aviso__titulo");
      expect(m).toContain("s-aviso__desc");
      expect(m).toContain('role="status"');
      expect(html(<Alert>x</Alert>)).toContain('role="alert"');
    });
  });

  describe("Skeleton (K15), EmptyState (K16), KpiCard (K5), Avatar (K17)", () => {
    it("Skeleton emite s-esq, su forma, y sigue oculto para lectores", () => {
      expect(clasesDe(html(<Skeleton data-testid="s" />), "s")).toEqual(expect.arrayContaining(["s-esq", "animate-pulse"]));
      expect(clasesDe(html(<Skeleton shape="metric" data-testid="s" />), "s")).toContain("s-esq--cifra");
      expect(clasesDe(html(<Skeleton shape="circle" data-testid="s" />), "s")).toContain("s-esq--circulo");
      expect(html(<Skeleton />)).toContain('aria-hidden="true"');
    });

    it("EmptyState emite s-vacio con sus partes y tamaños", () => {
      const m = html(<EmptyState title="Sin cobros" description="No hay cuotas." action={<button>Registrar</button>} data-testid="v" />);
      for (const parte of ["s-vacio__ic", "s-vacio__titulo", "s-vacio__texto", "s-vacio__accion"]) expect(m).toContain(parte);
      expect(clasesDe(m, "v")).toContain("s-vacio");
      expect(clasesDe(html(<EmptyState title="x" size="compact" data-testid="v" />), "v")).toContain("s-vacio--compacto");
      expect(clasesDe(html(<EmptyState title="x" size="inline" data-testid="v" />), "v")).toContain("s-vacio--linea");
    });

    it("KpiCard emite s-kpi con sus partes; interactiva es un control con teclado", () => {
      const m = html(<KpiCard label="Cobrado" periodo="dic" value="$800.000" subtitle="6 cuotas" testId="k" valueTestId="kv" />);
      expect(clasesDe(m, "k")).toContain("s-kpi");
      for (const parte of ["s-kpi__cab", "s-kpi__rotulo", "s-kpi__periodo", "s-kpi__pie"]) expect(m).toContain(parte);
      expect(clasesDe(m, "kv")).toContain("s-t-metric");
      expect(m).not.toContain('role="button"');
      const interactiva = html(<KpiCard label="Vencido" value="$120.000" tone="danger" compact onClick={() => {}} testId="k" />);
      expect(clasesDe(interactiva, "k")).toEqual(expect.arrayContaining(["s-kpi--peligro", "s-kpi--compacto", "s-card--accion"]));
      expect(interactiva).toContain('role="button"');
      expect(interactiva).toContain('tabindex="0"');
    });

    it("Avatar solo toma el tamaño v3 cuando se pide por propiedad", () => {
      const sinTamano = clasesDe(html(<Avatar data-testid="a"><AvatarFallback>LG</AvatarFallback></Avatar>), "a");
      expect(sinTamano).not.toContain("s-avatar");
      expect(sinTamano).toContain("h-10");
      expect(clasesDe(html(<Avatar size="md" data-testid="a" />), "a")).toContain("s-avatar");
      expect(clasesDe(html(<Avatar size="lg" data-testid="a" />), "a")).toEqual(expect.arrayContaining(["s-avatar", "s-avatar--lg"]));
    });
  });

  describe("Table y DataTable (K6)", () => {
    it("Table emite s-tabla dentro de su marco, con las variantes por propiedad", () => {
      const m = html(
        <Table compact stacked embedded data-testid="t">
          <TableHeader><TableRow><TableHead>Alumno</TableHead></TableRow></TableHeader>
          <TableBody><TableRow><TableCell data-rot="Alumno">Lucas</TableCell></TableRow></TableBody>
        </Table>,
      );
      expect(m).toContain("s-tabla-marco");
      expect(clasesDe(m, "t")).toEqual(expect.arrayContaining(["s-tabla", "s-tabla--compacta", "s-tabla--apila", "s-tabla--incrustada"]));
      expect(m).toContain('data-rot="Alumno"');
    });

    it("DataTable: el orden va en el th (aria-sort) y la paginación lleva sus partes", () => {
      type Fila = { nombre: string };
      const columnas: ColumnDef<Fila>[] = [{ accessorKey: "nombre", header: "Alumno", sortable: true }];
      const m = html(<DataTable columns={columnas} data={[{ nombre: "Lucas" }, { nombre: "Ana" }]} pageSize={1} />);
      expect(m).toMatch(/<th[^>]*aria-sort="none"[^>]*>/);
      expect(m).toContain("s-tabla__orden");
      for (const parte of ["s-pag", "s-pag__info", "s-pag__nav"]) expect(m).toContain(parte);
      expect(m).toContain('aria-label="Página anterior"');
    });
  });

  describe("Tabs y Segmented (K8)", () => {
    it("Tabs: subrayado por defecto y segmentado por propiedad; el panel entra con su clase", () => {
      const pestanas = (variant?: "underline" | "segmented") =>
        html(
          <Tabs value="a">
            <TabsList variant={variant} data-testid="lista">
              <TabsTrigger value="a" data-testid="tab-a">Rutinas</TabsTrigger>
              <TabsTrigger value="b" data-testid="tab-b">Ejercicios</TabsTrigger>
            </TabsList>
            <TabsContent value="a" data-testid="panel">contenido</TabsContent>
          </Tabs>,
        );
      const sub = pestanas();
      expect(clasesDe(sub, "lista")).toContain("s-tabs");
      expect(clasesDe(sub, "tab-a")).toContain("s-tab");
      expect(clasesDe(sub, "panel")).toContain("s-tab-panel");
      expect(sub).toMatch(/data-testid="tab-a"[^>]*|aria-selected="true"/);
      const seg = pestanas("segmented");
      expect(clasesDe(seg, "lista")).toContain("s-seg");
      expect(clasesDe(seg, "tab-b")).toContain("s-seg__op");
      expect(clasesDe(seg, "tab-b")).not.toContain("s-tab");
    });

    it("Segmented: s-seg, una opción por valor con su data-testid, y testId propio por opción (K0 b)", () => {
      const m = html(
        <Segmented
          value="semana"
          onChange={() => {}}
          data-testid="vista"
          options={[{ value: "dia", label: "Día", testId: "view-day-btn" }, { value: "semana", label: "Semana" }]}
        />,
      );
      expect(clasesDe(m, "vista")).toContain("s-seg");
      expect(clasesDe(m, "view-day-btn")).toContain("s-seg__op");
      expect(clasesDe(m, "vista-semana")).toContain("s-seg__op");
      expect(m).toMatch(/data-testid="vista-semana"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-testid="vista-semana"/);
    });
  });

  describe("Dialog (K9) y Sheet (K10)", () => {
    it("Dialog cerrado no se dibuja; con forceMount queda montado y oculto (K0 d)", () => {
      expect(html(<Dialog open={false}><DialogContent>x</DialogContent></Dialog>)).toBe("");
      const m = html(<Dialog open={false}><DialogContent forceMount data-testid="d">contenido</DialogContent></Dialog>);
      expect(m).toContain("contenido");
      expect(m).toMatch(/<dialog[^>]*class="[^"]*\bhidden\b[^"]*\bs-velo\b/);
      expect(m).not.toContain("data-saliendo");
    });

    it("Dialog abierto: velo, ventana de contenido libre, título, descripción y botón de cierre", () => {
      const m = html(
        <Dialog open>
          <DialogContent data-testid="d" size="lg">
            <DialogHeader><DialogTitle>Nuevo ejercicio</DialogTitle><DialogDescription>Datos básicos.</DialogDescription></DialogHeader>
            <DialogFooter><button>Guardar</button></DialogFooter>
          </DialogContent>
        </Dialog>,
      );
      expect(m).toMatch(/<dialog[^>]*role="dialog"[^>]*aria-modal="true"/);
      expect(m).toMatch(/<dialog[^>]*class="[^"]*\bs-velo\b/);
      expect(clasesDe(m, "d")).toEqual(expect.arrayContaining(["s-dialogo", "s-dialogo--libre", "s-dialogo--grande", "overflow-y-auto", "p-6"]));
      expect(m).toContain("s-dialogo__titulo");
      expect(m).toContain("s-dialogo__desc");
      expect(m).toMatch(/<button[^>]*aria-label="Cerrar"[^>]*class="[^"]*\bs-dialogo__cerrar\b/);
    });

    it("Dialog con layout=sections: cabecera, cuerpo con scroll y pie, sin el relleno de la ventana", () => {
      const m = html(
        <Dialog open>
          <DialogContent layout="sections" fullOnMobile data-testid="d">
            <DialogHeader data-testid="cab"><DialogTitle>Registrar pago</DialogTitle></DialogHeader>
            <DialogBody data-testid="cuerpo">campos</DialogBody>
            <DialogFooter data-testid="pie"><button>Cancelar</button><button>Registrar</button></DialogFooter>
          </DialogContent>
        </Dialog>,
      );
      const ventana = clasesDe(m, "d");
      expect(ventana).toEqual(expect.arrayContaining(["s-dialogo", "s-dialogo--completa"]));
      expect(ventana).not.toContain("s-dialogo--libre");
      expect(ventana).not.toContain("p-6");
      expect(clasesDe(m, "cab")).toContain("s-dialogo__cab");
      expect(clasesDe(m, "cuerpo")).toContain("s-dialogo__cuerpo");
      expect(clasesDe(m, "pie")).toEqual(["s-dialogo__pie"]);
    });

    it("Sheet: panel lateral con velo; forceMount lo deja montado y oculto", () => {
      const abierto = html(
        <Sheet open>
          <SheetContent wide data-testid="p"><SheetTitle>Detalle</SheetTitle><SheetDescription>Cupos</SheetDescription></SheetContent>
        </Sheet>,
      );
      expect(abierto).toMatch(/<dialog[^>]*class="[^"]*\bs-velo s-velo--lado\b/);
      expect(clasesDe(abierto, "p")).toEqual(expect.arrayContaining(["s-panel", "s-panel--libre", "s-panel--ancho"]));
      expect(abierto).toContain("s-panel__cerrar");
      expect(html(<Sheet open={false}><SheetContent>x</SheetContent></Sheet>)).toBe("");
      const montado = html(<Sheet open={false}><SheetContent forceMount>contenido</SheetContent></Sheet>);
      expect(montado).toContain("contenido");
      expect(montado).toMatch(/<dialog[^>]*class="[^"]*\bhidden\b/);
    });

    it("Sheet hacia otro lado no toma el panel v3 (está resuelto para el derecho)", () => {
      const m = html(<Sheet open><SheetContent side="left" data-testid="p">x</SheetContent></Sheet>);
      expect(clasesDe(m, "p")).not.toContain("s-panel");
      expect(m).toContain("s-velo--suelto");
    });
  });

  describe("DropdownMenu, Popover y Tooltip (K11)", () => {
    it("DropdownMenu abierto: menú con sus partes; el ítem destructivo va por propiedad", () => {
      const m = html(
        <DropdownMenu open>
          <DropdownMenuContent align="start" data-testid="m">
            <DropdownMenuLabel>Rutina</DropdownMenuLabel>
            <DropdownMenuItem data-testid="i">Duplicar<DropdownMenuShortcut>D</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuCheckboxItem checked data-testid="c">Compartida</DropdownMenuCheckboxItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" inset data-testid="x">Archivar</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>,
      );
      expect(clasesDe(m, "m")).toContain("s-menu");
      expect(m).toContain('data-alinea="start"');
      expect(m).not.toMatch(/<div[^>]*role="menu"[^>]*\shidden/);
      expect(clasesDe(m, "i")).toContain("s-menu__item");
      expect(clasesDe(m, "c")).toEqual(expect.arrayContaining(["s-menu__item", "s-menu__item--sangria"]));
      expect(clasesDe(m, "x")).toEqual(expect.arrayContaining(["s-menu__item--peligro", "s-menu__item--sangria"]));
      for (const parte of ["s-menu__rotulo", "s-menu__sep", "s-menu__atajo"]) expect(m).toContain(parte);
    });

    it("DropdownMenu y Popover cerrados: nada, o montados y con hidden si llevan forceMount (K0 d)", () => {
      expect(html(<DropdownMenu open={false}><DropdownMenuContent>x</DropdownMenuContent></DropdownMenu>)).not.toContain('role="menu"');
      const menu = html(<DropdownMenu open={false}><DropdownMenuContent forceMount>opciones</DropdownMenuContent></DropdownMenu>);
      expect(menu).toContain("opciones");
      expect(menu).toMatch(/role="menu"[^>]*\shidden=""|\shidden=""[^>]*role="menu"/);
      expect(html(<Popover open={false}><PopoverContent>x</PopoverContent></Popover>)).not.toContain("s-popover");
      const pop = html(<Popover open={false}><PopoverContent forceMount data-testid="p">ayuda</PopoverContent></Popover>);
      expect(pop).toContain("ayuda");
      expect(pop).toMatch(/\shidden=""/);
    });

    it("Popover abierto es un menú con relleno; Tooltip emite s-tip con role=tooltip", () => {
      const pop = html(<Popover open><PopoverContent data-testid="p">ayuda</PopoverContent></Popover>);
      expect(clasesDe(pop, "p")).toEqual(expect.arrayContaining(["s-menu", "s-popover"]));
      expect(pop).toContain('data-alinea="center"');
      const tip = html(<Tooltip open><TooltipContent data-testid="t">Agenda</TooltipContent></Tooltip>);
      expect(clasesDe(tip, "t")).toContain("s-tip");
      expect(tip).toContain('role="tooltip"');
    });
  });
});
