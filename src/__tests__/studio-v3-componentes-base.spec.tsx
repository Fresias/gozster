import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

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
import {
  Toast,
  Toaster,
  ToastProvider,
  toast,
  toastStore,
  dismissToast,
  removeToast,
  useToast,
  TOAST_DEFAULT_DURATION,
} from "@/components/ui/toast";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { PageHeader } from "@/components/ui/page-header";
import {
  Toolbar,
  ToolbarFilters,
  FilterBar,
  BulkActionsBar,
} from "@/components/ui/toolbar";
import { Pagination } from "@/components/ui/pagination";
import { Collapsible } from "@/components/ui/collapsible";
import { X } from "@/components/ui/icons";
import { medirArchivo } from "./helpers/studio-v3-deuda";

const ARCHIVOS = [
  "icon-button",
  "field",
  "input",
  "select",
  "textarea",
  "checkbox",
  "radio",
  "switch",
  "search-input",
  "chip",
  "toast",
  "confirm-dialog",
  "page-header",
  "toolbar",
  "pagination",
  "collapsible",
] as const;

const DIR_UI = "src/components/ui";
const DIR_V3 = "src/app/(coach)/studio/v3";

const leer = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");
const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);
const noop = () => {};

/** Devuelve la etiqueta de apertura del primer elemento que tiene ese `data-testid`. */
function etiqueta(markup: string, testId: string): string {
  const m = markup.match(new RegExp(`<[a-z0-9]+\\b[^>]*data-testid="${testId}"[^>]*>`));
  if (!m) throw new Error(`No hay elemento con data-testid="${testId}" en: ${markup}`);
  return m[0];
}

/** Valor de un atributo dentro de una etiqueta de apertura. */
function atributo(tag: string, nombre: string): string | null {
  const m = tag.match(new RegExp(`\\s${nombre}="([^"]*)"`));
  return m ? m[1]! : null;
}

/** Quita comentarios de bloque y de línea: lo que se mide es el código. */
const sinComentarios = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[\s;{}(),])\/\/[^\n]*/g, "$1");

const clases = (tag: string) => (atributo(tag, "class") ?? "").split(/\s+/).filter(Boolean);

describe("Studio v3 · componentes base (K2, K3, K7, K13, K14, K18, K19, K20, K25)", () => {
  describe("K2 · IconButton", () => {
    it("es un <button type=button> con nombre accesible, clase raíz y data-testid", () => {
      const tag = etiqueta(
        html(
          <IconButton aria-label="Cerrar" data-testid="cerrar">
            <X className="s-ic s-ic-16" />
          </IconButton>,
        ),
        "cerrar",
      );
      expect(tag.startsWith("<button")).toBe(true);
      expect(atributo(tag, "type")).toBe("button");
      expect(atributo(tag, "aria-label")).toBe("Cerrar");
      expect(clases(tag)).toEqual(["s-icon-btn"]);
    });

    it("emite una clase por variante, tamaño y forma", () => {
      const tag = (p: Partial<React.ComponentProps<typeof IconButton>>) =>
        clases(etiqueta(html(<IconButton aria-label="x" data-testid="b" {...p} />), "b"));
      expect(tag({ variant: "outline" })).toContain("s-icon-btn--contorno");
      expect(tag({ variant: "ghost" })).not.toContain("s-icon-btn--contorno");
      expect(tag({ size: "sm" })).toContain("s-icon-btn--sm");
      expect(tag({ size: "lg" })).toContain("s-icon-btn--lg");
      expect(tag({ size: "md" })).toEqual(["s-icon-btn"]);
      expect(tag({ shape: "round" })).toContain("s-icon-btn--redondo");
    });

    it("deja pasar aria-pressed y disabled", () => {
      const tag = etiqueta(
        html(<IconButton aria-label="Personalizar" aria-pressed disabled data-testid="b" />),
        "b",
      );
      expect(atributo(tag, "aria-pressed")).toBe("true");
      expect(tag).toContain("disabled");
    });

    it("aria-label es obligatorio por tipo", () => {
      // @ts-expect-error falta aria-label: un botón de solo ícono necesita nombre accesible
      const sinNombre = <IconButton data-testid="b" />;
      expect(React.isValidElement(sinNombre)).toBe(true);
    });
  });

  describe("K3 · Input, Select, Textarea", () => {
    it("Input es un <input> real con sus atributos nativos, clase raíz y data-testid", () => {
      const tag = etiqueta(
        html(
          <Input
            name="email"
            type="email"
            placeholder="alumno@email.com"
            defaultValue="a@b.co"
            htmlSize={30}
            data-testid="email"
          />,
        ),
        "email",
      );
      expect(tag.startsWith("<input")).toBe(true);
      expect(atributo(tag, "name")).toBe("email");
      expect(atributo(tag, "type")).toBe("email");
      expect(atributo(tag, "value")).toBe("a@b.co");
      expect(atributo(tag, "size")).toBe("30");
      expect(clases(tag)).toEqual(["s-input"]);
    });

    it("Input emite una clase por tamaño y variante, y marca error y pendiente", () => {
      const tag = (p: React.ComponentProps<typeof Input>) =>
        etiqueta(html(<Input data-testid="i" {...p} />), "i");
      expect(clases(tag({ size: "sm" }))).toContain("s-input--sm");
      expect(clases(tag({ size: "lg" }))).toContain("s-input--lg");
      expect(clases(tag({ variant: "numeric" }))).toContain("s-input--num");
      expect(clases(tag({ variant: "title" }))).toContain("s-input--titulo");
      expect(atributo(tag({ invalid: true }), "aria-invalid")).toBe("true");
      expect(atributo(tag({}), "aria-invalid")).toBeNull();
      expect(atributo(tag({ pending: true }), "data-pendiente")).toBe("true");
    });

    it("Select es un <select> real que funciona sin JavaScript (name y defaultValue)", () => {
      const markup = html(
        <Select name="sexo" defaultValue="F" data-testid="sexo" placeholder="Elegir">
          <option value="F">Femenino</option>
          <option value="M">Masculino</option>
        </Select>,
      );
      const tag = etiqueta(markup, "sexo");
      expect(tag.startsWith("<select")).toBe(true);
      expect(atributo(tag, "name")).toBe("sexo");
      expect(clases(tag)).toEqual(["s-select"]);
      expect(markup).toContain('<option value="">Elegir</option>');
      expect(markup).toMatch(/<option value="F" selected="">Femenino<\/option>/);
      expect(markup).toContain('<option value="M">Masculino</option>');
    });

    it("Select arma un data-testid por opción y emite una clase por tamaño", () => {
      const markup = html(
        <Select
          size="sm"
          data-testid="filas"
          defaultValue="20"
          options={[
            { value: "10", label: 10 },
            { value: "20", label: 20, "data-testid": "veinte" },
            "50",
          ]}
        />,
      );
      expect(clases(etiqueta(markup, "filas"))).toEqual(["s-select", "s-select--sm"]);
      expect(etiqueta(markup, "filas-10")).toContain('value="10"');
      expect(etiqueta(markup, "veinte")).toContain('value="20"');
      expect(etiqueta(markup, "filas-50")).toContain('value="50"');
      expect(clases(etiqueta(html(<Select size="lg" data-testid="s" />), "s"))).toContain(
        "s-select--lg",
      );
      expect(
        atributo(etiqueta(html(<Select invalid data-testid="s" />), "s"), "aria-invalid"),
      ).toBe("true");
    });

    it("Textarea es un <textarea> real con clase raíz, data-testid y error", () => {
      const markup = html(
        <Textarea name="nota" rows={3} defaultValue="Hola" invalid data-testid="nota" />,
      );
      const tag = etiqueta(markup, "nota");
      expect(tag.startsWith("<textarea")).toBe(true);
      expect(atributo(tag, "name")).toBe("nota");
      expect(atributo(tag, "rows")).toBe("3");
      expect(atributo(tag, "aria-invalid")).toBe("true");
      expect(clases(tag)).toEqual(["s-textarea"]);
      expect(markup).toContain(">Hola</textarea>");
    });
  });

  describe("K3 · Checkbox, Radio, Switch", () => {
    it("Checkbox es un <input type=checkbox> real; con rótulo queda dentro de s-opcion-linea", () => {
      const suelto = html(<Checkbox aria-label="Seleccionar" data-testid="c" />);
      const tag = etiqueta(suelto, "c");
      expect(suelto.startsWith("<input")).toBe(true);
      expect(atributo(tag, "type")).toBe("checkbox");
      expect(clases(tag)).toEqual(["s-check"]);

      const conRotulo = html(
        <Checkbox name="act" value="funcional" defaultChecked label="Funcional" data-testid="c" />,
      );
      expect(conRotulo.startsWith('<label class="s-opcion-linea">')).toBe(true);
      expect(conRotulo).toContain("Funcional</label>");
      const dentro = etiqueta(conRotulo, "c");
      expect(atributo(dentro, "name")).toBe("act");
      expect(atributo(dentro, "value")).toBe("funcional");
      expect(dentro).toContain("checked");
    });

    it("Radio es un <input type=radio> real y cada opción lleva su data-testid", () => {
      const markup = html(
        <div>
          <Radio name="veces" value="2" defaultChecked label="2 veces" data-testid="veces-2" />
          <Radio name="veces" value="3" label="3 veces" data-testid="veces-3" />
        </div>,
      );
      const dos = etiqueta(markup, "veces-2");
      const tres = etiqueta(markup, "veces-3");
      expect(atributo(dos, "type")).toBe("radio");
      expect(clases(dos)).toEqual(["s-radio"]);
      expect(atributo(dos, "name")).toBe("veces");
      expect(dos).toContain("checked");
      expect(atributo(tres, "value")).toBe("3");
      expect(markup.match(/<label class="s-opcion-linea">/g)).toHaveLength(2);
    });

    it("Switch es un <input type=checkbox role=switch> real", () => {
      const markup = html(<Switch name="recordatorios" defaultChecked data-testid="sw" />);
      const tag = etiqueta(markup, "sw");
      expect(markup.startsWith("<input")).toBe(true);
      expect(atributo(tag, "type")).toBe("checkbox");
      expect(atributo(tag, "role")).toBe("switch");
      expect(atributo(tag, "name")).toBe("recordatorios");
      expect(clases(tag)).toEqual(["s-switch"]);
      expect(html(<Switch label="Recordatorios" />).startsWith('<label class="s-opcion-linea">')).toBe(
        true,
      );
    });
  });

  describe("K3 · SearchInput", () => {
    it("dibuja el grupo con la lupa, el <input> y la tecla de atajo", () => {
      const markup = html(
        <SearchInput placeholder="Buscar alumno" shortcut="Ctrl K" data-testid="buscar" />,
      );
      expect(markup.startsWith('<div class="s-input-grupo">')).toBe(true);
      expect(markup).toMatch(/<svg[^>]*class="s-ic s-ic-16"/);
      const tag = etiqueta(markup, "buscar");
      expect(tag.startsWith("<input")).toBe(true);
      expect(atributo(tag, "role")).toBe("searchbox");
      expect(atributo(tag, "placeholder")).toBe("Buscar alumno");
      expect(clases(tag)).toEqual(["s-input"]);
      expect(markup).toContain('<span class="s-kbd" aria-hidden="true">Ctrl K</span>');
      // La lupa va inmediatamente antes del campo: de eso depende el margen del CSS.
      expect(markup).toMatch(/<\/svg><input/);
    });

    it("con valor y onClear cambia la tecla por el botón de limpiar", () => {
      const markup = html(
        <SearchInput
          value="ana"
          onChange={noop}
          onClear={noop}
          shortcut="Ctrl K"
          size="sm"
          className="s-barra__busqueda"
          data-testid="buscar"
        />,
      );
      expect(markup.startsWith('<div class="s-input-grupo s-barra__busqueda"')).toBe(true);
      expect(markup).toContain('data-limpiable="true"');
      const limpiar = etiqueta(markup, "buscar-limpiar");
      expect(limpiar.startsWith("<button")).toBe(true);
      expect(atributo(limpiar, "aria-label")).toBe("Limpiar búsqueda");
      expect(clases(limpiar)).toEqual(["s-icon-btn", "s-icon-btn--sm", "s-input-grupo__limpiar"]);
      expect(markup).not.toContain("s-kbd");
      expect(clases(etiqueta(markup, "buscar"))).toEqual(["s-input", "s-input--sm"]);
      // Sin valor no hay nada que limpiar.
      expect(html(<SearchInput value="" onChange={noop} onClear={noop} />)).not.toContain(
        "s-input-grupo__limpiar",
      );
    });
  });

  describe("K3 · Field", () => {
    it("une el rótulo con el control por htmlFor/id y la ayuda por aria-describedby", () => {
      const markup = html(
        <Field label="Email" help="Le llega la invitación." required data-testid="campo">
          <Input name="email" data-testid="email" />
        </Field>,
      );
      expect(clases(etiqueta(markup, "campo"))).toEqual(["s-field"]);
      const control = etiqueta(markup, "email");
      const id = atributo(control, "id");
      expect(id).toBeTruthy();
      expect(markup).toContain(`<label class="s-field__rotulo" for="${id}">Email`);
      expect(markup).toContain('<span class="s-field__req" aria-hidden="true">*</span>');
      expect(atributo(control, "aria-required")).toBe("true");
      expect(atributo(control, "aria-invalid")).toBeNull();
      const descrito = atributo(control, "aria-describedby");
      expect(descrito).toBeTruthy();
      expect(markup).toContain(
        `<span class="s-field__ayuda" id="${descrito}">Le llega la invitación.</span>`,
      );
    });

    it("con error marca aria-invalid, lo une por aria-describedby y reemplaza la ayuda", () => {
      const markup = html(
        <Field label="Teléfono" htmlFor="tel" help="Con código de área." error="Faltan dígitos.">
          <Input name="tel" data-testid="tel" />
        </Field>,
      );
      const control = etiqueta(markup, "tel");
      expect(atributo(control, "id")).toBe("tel");
      expect(atributo(control, "aria-invalid")).toBe("true");
      expect(atributo(control, "aria-describedby")).toBe("tel-mensaje");
      expect(markup).toMatch(
        /<span class="s-field__error" id="tel-mensaje"><svg[^>]*class="s-ic s-ic-16"[^>]*>.*?<\/svg>Faltan dígitos\.<\/span>/,
      );
      expect(markup).not.toContain("Con código de área.");
      expect(markup).not.toContain("s-field__ayuda");
    });

    it("respeta el id y el aria-describedby propios del control", () => {
      const control = etiqueta(
        html(
          <Field label="Nota" help="Opcional.">
            <Textarea id="nota" aria-describedby="otra" data-testid="nota" />
          </Field>,
        ),
        "nota",
      );
      expect(atributo(control, "id")).toBe("nota");
      expect(atributo(control, "aria-describedby")).toBe("otra nota-mensaje");
    });

    it("marca «(opcional)», pendiente, éxito, contador, accesorio y guardado", () => {
      const opcional = html(
        <Field label="Arancel" optional htmlFor="a">
          <Input />
        </Field>,
      );
      expect(opcional).toContain('<span class="s-field__opcional">(opcional)</span>');

      const pendiente = html(
        <Field label="Plan" htmlFor="p" pending help="Falta elegir un plan.">
          <Select data-testid="plan" />
        </Field>,
      );
      expect(atributo(etiqueta(pendiente, "plan"), "data-pendiente")).toBe("true");
      expect(atributo(etiqueta(pendiente, "plan"), "aria-invalid")).toBeNull();
      expect(pendiente).toContain('<span class="s-msj s-msj--aviso" id="p-mensaje">');

      const exito = html(
        <Field label="Alias" htmlFor="al" success="Disponible." counter="5 / 20">
          <Input data-testid="alias" />
        </Field>,
      );
      expect(exito).toContain('<span class="s-msj s-msj--ok" id="al-mensaje">');
      expect(exito).toContain('<div class="s-field__pie">');
      expect(exito).toContain(
        '<span class="s-field__ayuda s-field__contador" id="al-contador">5 / 20</span>',
      );
      expect(atributo(etiqueta(exito, "alias"), "aria-describedby")).toBe(
        "al-mensaje al-contador",
      );

      const accesorio = html(
        <Field label="Peso" htmlFor="peso" saved labelAccessory={<Switch aria-label="En libras" />}>
          <Input />
        </Field>,
      );
      expect(accesorio).toContain('<div class="s-field__cab">');
      expect(accesorio).toMatch(/<span class="s-msj s-msj--ok" role="status"[^>]*>.*Guardado<\/span>/);
      expect(accesorio).toContain('role="switch"');
    });

    it("acepta una función como hijo para controles compuestos", () => {
      const markup = html(
        <Field label="Buscar" htmlFor="q" error="Sin resultados.">
          {(control) => <SearchInput {...control} data-testid="q" />}
        </Field>,
      );
      const control = etiqueta(markup, "q");
      expect(atributo(control, "id")).toBe("q");
      expect(atributo(control, "aria-invalid")).toBe("true");
      expect(atributo(control, "aria-describedby")).toBe("q-mensaje");
    });
  });

  describe("K7 · Chip", () => {
    it("Chip es un <span> con clase raíz, data-testid y una clase por variante", () => {
      const tag = (p: React.ComponentProps<typeof Chip>) =>
        etiqueta(html(<Chip data-testid="ficha" {...p} />), "ficha");
      expect(tag({}).startsWith("<span")).toBe(true);
      expect(clases(tag({}))).toEqual(["s-chip"]);
      expect(clases(tag({ variant: "success" }))).toEqual(["s-chip", "s-chip--ok"]);
      expect(clases(tag({ variant: "warning" }))).toEqual(["s-chip", "s-chip--aviso"]);
      expect(clases(tag({ variant: "error" }))).toEqual(["s-chip", "s-chip--error"]);
      expect(clases(tag({ variant: "ink" }))).toEqual(["s-chip", "s-chip--tinta"]);
      expect(clases(tag({ variant: "outline" }))).toEqual(["s-chip", "s-chip--contorno"]);
      expect(clases(tag({ variant: "key" }))).toEqual(["s-chip", "s-chip--tecla"]);
    });

    it("el estado nunca va por color solo: punto o ícono más texto", () => {
      expect(html(<Chip variant="success" dot>Al día</Chip>)).toBe(
        '<span class="s-chip s-chip--ok"><i class="s-chip__punto" aria-hidden="true"></i>Al día</span>',
      );
    });

    it("ChipButton es un <button> de filtro con aria-pressed y contador como único span final", () => {
      const markup = html(
        <ChipButton pressed count={40} data-testid="todos">
          Todos
        </ChipButton>,
      );
      expect(markup).toBe(
        '<button type="button" aria-pressed="true" class="s-chip s-chip--accion" data-testid="todos">Todos <span class="s-chip__n">40</span></button>',
      );
      expect(html(<ChipButton pressed={false}>Vencidos</ChipButton>)).toContain(
        'aria-pressed="false"',
      );
      expect(html(<ChipButton>Abrir</ChipButton>)).not.toContain("aria-pressed");
    });

    it("ChipButton cubre «agregar», removible y seleccionable con rol", () => {
      const agregar = html(<ChipButton variant="add">Actividad</ChipButton>);
      expect(agregar).toContain('class="s-chip s-chip--accion s-chip--agregar"');
      expect(agregar).toMatch(/<svg[^>]*class="s-ic s-ic-16"[^>]*>.*<\/svg>Actividad/);

      const removible = html(<ChipButton pressed removable>Boxeo</ChipButton>);
      expect(removible).toMatch(/Boxeo<svg[^>]*class="s-ic s-ic-16"/);

      const conRol = html(<ChipButton pressed tone="warning">Warmup</ChipButton>);
      expect(conRol).toContain('class="s-chip s-chip--accion s-chip--aviso"');
      expect(html(<ChipButton pressed tone="error">Dropset</ChipButton>)).toContain(
        "s-chip--error",
      );
    });
  });

  describe("K13 · Toast", () => {
    afterEach(() => removeToast());

    it("Toaster dibuja la región aria-live con su clase raíz y data-testid", () => {
      const markup = html(<Toaster data-testid="avisos" />);
      const tag = etiqueta(markup, "avisos");
      expect(clases(tag)).toEqual(["s-toasts"]);
      expect(atributo(tag, "aria-live")).toBe("polite");
      expect(atributo(tag, "aria-label")).toBe("Avisos");
    });

    it("ToastProvider dibuja a sus hijos y la región después", () => {
      const markup = html(
        <ToastProvider data-testid="avisos">
          <main>Contenido</main>
        </ToastProvider>,
      );
      expect(markup.startsWith("<main>Contenido</main><div")).toBe(true);
      expect(markup).toContain('class="s-toasts"');
    });

    it("Toast emite la clase de cada variante y el rol que corresponde", () => {
      const tag = (p: Partial<React.ComponentProps<typeof Toast>>) =>
        etiqueta(
          html(
            <Toast data-testid="aviso" {...p}>
              Texto
            </Toast>,
          ),
          "aviso",
        );
      expect(clases(tag({}))).toEqual(["s-toast"]);
      expect(atributo(tag({}), "role")).toBe("status");
      expect(clases(tag({ variant: "success" }))).toEqual(["s-toast", "s-toast--ok"]);
      expect(atributo(tag({ variant: "success" }), "role")).toBe("status");
      expect(clases(tag({ variant: "error" }))).toEqual(["s-toast", "s-toast--error"]);
      expect(atributo(tag({ variant: "error" }), "role")).toBe("alert");
      expect(atributo(tag({}), "data-saliendo")).toBeNull();
      expect(tag({ leaving: true })).toContain("data-saliendo");
    });

    it("Toast dibuja ícono, texto, acción y cerrar, en ese orden", () => {
      const markup = html(
        <Toast
          variant="success"
          action={{ label: "Deshacer", onClick: noop, "data-testid": "deshacer" }}
          onClose={noop}
        >
          Alumno dado de baja
        </Toast>,
      );
      expect(markup).toMatch(
        /^<div role="status" class="s-toast s-toast--ok"><svg[^>]*class="s-ic s-ic-20"[^>]*>.*?<\/svg><span>Alumno dado de baja<\/span><button type="button" class="s-toast__accion" data-testid="deshacer">Deshacer<\/button><button type="button" class="s-icon-btn s-icon-btn--sm s-icon-btn--redondo s-toast__cerrar" aria-label="Cerrar aviso">/,
      );
      const simple = html(<Toast>Listo</Toast>);
      expect(simple).not.toContain("s-toast__accion");
      expect(simple).not.toContain("s-toast__cerrar");
    });

    it("toast() apila avisos en el almacén con variante, acción y duración", () => {
      expect(toastStore.getSnapshot()).toHaveLength(0);
      const a = toast("Neutro");
      const b = toast.success("Guardado", { duration: 0 });
      const c = toast.error("No se pudo guardar", {
        action: { label: "Reintentar", onClick: noop },
      });
      const lista = toastStore.getSnapshot();
      expect(lista.map((t) => t.id)).toEqual([a, b, c]);
      expect(lista.map((t) => t.variant)).toEqual(["neutral", "success", "error"]);
      expect(lista[0]!.duration).toBe(TOAST_DEFAULT_DURATION);
      expect(TOAST_DEFAULT_DURATION).toBe(5000);
      expect(lista[1]!.duration).toBe(0);
      expect(lista[2]!.action?.label).toBe("Reintentar");
      expect(lista.every((t) => !t.leaving)).toBe(true);
    });

    it("cerrar pasa por el estado de salida antes de quitar el aviso, y avisa a quien escucha", () => {
      let avisos = 0;
      const soltar = toastStore.subscribe(() => {
        avisos += 1;
      });
      const id = toast("Uno");
      toast("Dos");
      expect(avisos).toBe(2);

      dismissToast(id);
      expect(toastStore.getSnapshot().map((t) => t.leaving)).toEqual([true, false]);
      expect(avisos).toBe(3);
      dismissToast(id);
      expect(avisos).toBe(3);

      removeToast(id);
      expect(toastStore.getSnapshot().map((t) => t.message)).toEqual(["Dos"]);

      useToast().dismiss();
      expect(toastStore.getSnapshot().every((t) => t.leaving)).toBe(true);
      soltar();
      toast("Tres");
      expect(avisos).toBe(5);
    });

    it("repetir un id reemplaza el aviso y el servidor siempre dibuja la región vacía", () => {
      toast("Guardando", { id: "guardado" });
      toast.success("Guardado", { id: "guardado" });
      const lista = toastStore.getSnapshot();
      expect(lista).toHaveLength(1);
      expect(lista[0]!.message).toBe("Guardado");
      expect(toastStore.getServerSnapshot()).toHaveLength(0);
      expect(html(<Toaster />)).not.toContain("s-toast ");
      expect(useToast().toast).toBe(toast);
    });
  });

  describe("K14 · ConfirmDialog", () => {
    const base = {
      onOpenChange: noop,
      onConfirm: noop,
      title: "¿Dar de baja a Julián Paz?",
      description: "Deja de ver su rutina. Su historial se conserva.",
      confirmLabel: "Dar de baja",
    };

    it("abierta es un alertdialog nombrado por su título y descripto por la consecuencia", () => {
      const markup = html(<ConfirmDialog open destructive data-testid="baja" {...base} />);
      expect(markup).toContain("<dialog");
      const tag = etiqueta(markup, "baja");
      // El rol y el nombre accesible van en el <dialog> (la ventana modal), no en el panel de adentro.
      const ventana = markup.match(/<dialog\b[^>]*>/)![0];
      expect(atributo(ventana, "role")).toBe("alertdialog");
      expect(atributo(ventana, "aria-modal")).toBe("true");
      expect(atributo(ventana, "aria-labelledby")).toBeTruthy();
      expect(atributo(ventana, "aria-describedby")).toBeTruthy();
      expect(atributo(tag, "role")).toBeNull();
      expect(clases(tag)).toEqual(expect.arrayContaining(["s-confirma", "s-dialogo--chico"]));

      const tituloId = atributo(ventana, "aria-labelledby");
      const descId = atributo(ventana, "aria-describedby");
      expect(tituloId).toBeTruthy();
      expect(descId).toBeTruthy();
      expect(markup).toMatch(
        new RegExp(`<h2[^>]*id="${tituloId}"[^>]*>¿Dar de baja a Julián Paz\\?</h2>`),
      );
      expect(markup).toMatch(new RegExp(`<p[^>]*id="${descId}"[^>]*>Deja de ver su rutina`));
      expect(markup).toMatch(/<div class="s-confirma__ic" aria-hidden="true"><svg[^>]*class="s-ic s-ic-20"/);
    });

    it("«Cancelar» va primero y la acción lleva su verbo y la variante destructiva", () => {
      const markup = html(<ConfirmDialog open destructive data-testid="baja" {...base} />);
      const cancelar = markup.indexOf('data-testid="baja-cancelar"');
      const confirmar = markup.indexOf('data-testid="baja-confirmar"');
      expect(cancelar).toBeGreaterThan(-1);
      expect(confirmar).toBeGreaterThan(cancelar);
      expect(markup).toMatch(/data-testid="baja-cancelar"[^>]*>Cancelar<\/button>/);
      expect(markup).toMatch(/data-testid="baja-confirmar"[^>]*>Dar de baja<\/button>/);
      expect(etiqueta(markup, "baja-confirmar")).toContain("bg-destructive");
      expect(etiqueta(markup, "baja-confirmar")).not.toContain("aria-busy");

      const comun = html(<ConfirmDialog open data-testid="aviso" {...base} cancelLabel="Volver" />);
      expect(etiqueta(comun, "aviso-confirmar")).not.toContain("bg-destructive");
      expect(comun).toContain('class="s-confirma__ic s-confirma__ic--aviso"');
      expect(comun).toMatch(/data-testid="aviso-cancelar"[^>]*>Volver<\/button>/);
    });

    it("guardando: la acción queda con aria-busy y los dos botones deshabilitados", () => {
      const markup = html(<ConfirmDialog open destructive busy data-testid="baja" {...base} />);
      const confirmar = etiqueta(markup, "baja-confirmar");
      expect(atributo(confirmar, "aria-busy")).toBe("true");
      expect(confirmar).toContain("disabled");
      expect(etiqueta(markup, "baja-cancelar")).toContain("disabled");
    });

    it("cerrada no deja nada en el HTML, salvo con forceMount", () => {
      expect(html(<ConfirmDialog open={false} {...base} />)).toBe("");
      const montada = html(<ConfirmDialog open={false} forceMount data-testid="baja" {...base} />);
      expect(atributo(montada.match(/<dialog\b[^>]*>/)![0], "role")).toBe("alertdialog");
      expect(montada).toContain("Dar de baja");
    });
  });

  describe("K18 · PageHeader", () => {
    it("dibuja título, descripción y acciones con su clase raíz y data-testid", () => {
      const markup = html(
        <PageHeader
          title="Alumnos"
          description="40 activos"
          actions={<button type="button">Alta</button>}
          data-testid="cab"
        />,
      );
      expect(clases(etiqueta(markup, "cab"))).toEqual(["s-pag-cab"]);
      expect(markup).toContain(
        '<div class="s-pag-cab__txt"><h1 class="s-t-d">Alumnos</h1><p class="s-pag-cab__desc">40 activos</p></div>',
      );
      expect(markup).toContain(
        '<div class="s-pag-cab__acciones"><button type="button">Alta</button></div>',
      );
    });

    it("sin descripción ni acciones no deja contenedores vacíos; headingLevel cambia el título", () => {
      const markup = html(<PageHeader title="Cobros" headingLevel={2} />);
      expect(markup).toBe(
        '<div class="s-pag-cab"><div class="s-pag-cab__txt"><h2 class="s-t-d">Cobros</h2></div></div>',
      );
    });

    it("la fila superior lleva las migas (aria-current en la última) y la ficha de contexto", () => {
      const markup = html(
        <PageHeader
          title="Lucas Giménez"
          breadcrumbs={[
            { label: "Alumnos", href: "/studio/alumnos", "data-testid": "miga-alumnos" },
            { label: "Lucas Giménez" },
          ]}
          context={<Chip>Julio 2026</Chip>}
        />,
      );
      expect(markup).toContain('<div class="s-pag-cab__sup"><nav class="s-migas" aria-label="Ruta">');
      expect(markup).toContain('<a href="/studio/alumnos" data-testid="miga-alumnos">Alumnos</a>');
      expect(markup).toContain('<span aria-current="page">Lucas Giménez</span>');
      expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
      expect(markup).toMatch(/<\/a><svg[^>]*class="s-ic s-ic-16"/);
      expect(markup).toContain('</nav><span class="s-chip">Julio 2026</span></div>');
    });
  });

  describe("K19 · Toolbar, FilterBar y acciones masivas", () => {
    const opciones = [
      { value: "todos", label: "Todos", count: 40 },
      { value: "al-dia", label: "Al día", count: 31, "data-testid": "f-al-dia" },
      { value: "vencidos", label: "Vencidos", count: 4, disabled: true },
    ] as const;

    it("Toolbar ordena búsqueda, hijos y final dentro de s-barra, con data-testid", () => {
      const markup = html(
        <Toolbar
          data-testid="barra"
          search={<SearchInput placeholder="Buscar alumno" />}
          end={<button type="button">Filtros</button>}
        >
          <ToolbarFilters data-testid="grupo">
            <ChipButton pressed>Todos</ChipButton>
          </ToolbarFilters>
        </Toolbar>,
      );
      expect(clases(etiqueta(markup, "barra"))).toEqual(["s-barra"]);
      expect(markup).toContain('<div class="s-barra__busqueda"><div class="s-input-grupo">');
      const grupo = etiqueta(markup, "grupo");
      expect(clases(grupo)).toEqual(["s-barra__filtros"]);
      expect(atributo(grupo, "role")).toBe("group");
      expect(atributo(grupo, "aria-label")).toBe("Filtros");
      expect(markup).toContain('<div class="s-barra__fin"><button type="button">Filtros</button></div>');
      expect(markup.indexOf("s-barra__busqueda")).toBeLessThan(markup.indexOf("s-barra__filtros"));
      expect(markup.indexOf("s-barra__filtros")).toBeLessThan(markup.indexOf("s-barra__fin"));
      expect(html(<Toolbar />)).toBe('<div class="s-barra"></div>');
    });

    it("FilterBar dibuja una ficha por opción con aria-pressed y un data-testid por opción", () => {
      const markup = html(
        <FilterBar options={opciones} value="todos" onChange={noop} data-testid="filtros" />,
      );
      expect(clases(etiqueta(markup, "filtros"))).toEqual(["s-barra__filtros"]);
      const todos = etiqueta(markup, "filtros-todos");
      expect(todos.startsWith("<button")).toBe(true);
      expect(atributo(todos, "aria-pressed")).toBe("true");
      expect(clases(todos)).toEqual(["s-chip", "s-chip--accion"]);
      expect(atributo(etiqueta(markup, "f-al-dia"), "aria-pressed")).toBe("false");
      expect(etiqueta(markup, "filtros-vencidos")).toContain("disabled");
      expect(markup).toContain('Todos <span class="s-chip__n">40</span></button>');
    });

    it("FilterBar acepta varios filtros elegidos a la vez", () => {
      const markup = html(
        <FilterBar
          options={opciones}
          value={["todos", "al-dia"]}
          onChange={noop}
          aria-label="Estado de la cuota"
          data-testid="filtros"
        />,
      );
      expect(atributo(etiqueta(markup, "filtros"), "aria-label")).toBe("Estado de la cuota");
      expect(atributo(etiqueta(markup, "filtros-todos"), "aria-pressed")).toBe("true");
      expect(atributo(etiqueta(markup, "f-al-dia"), "aria-pressed")).toBe("true");
      expect(atributo(etiqueta(markup, "filtros-vencidos"), "aria-pressed")).toBe("false");
    });

    it("BulkActionsBar aparece solo con selección y nombra cuántos hay", () => {
      expect(html(<BulkActionsBar count={0} />)).toBe("");
      const markup = html(
        <BulkActionsBar count={2} onClear={noop} data-testid="masiva">
          <button type="button">Escribirles</button>
        </BulkActionsBar>,
      );
      const tag = etiqueta(markup, "masiva");
      expect(clases(tag)).toEqual(["s-masiva"]);
      expect(atributo(tag, "role")).toBe("group");
      expect(markup).toContain('<span class="s-t-strong" aria-live="polite">2 seleccionados</span>');
      expect(markup).toContain('aria-label="Quitar selección"');
      expect(html(<BulkActionsBar count={1} />)).toContain(">1 seleccionado</span>");
      expect(html(<BulkActionsBar count={3} label="3 alumnos" />)).toContain(">3 alumnos</span>");
    });
  });

  describe("K20 · Pagination", () => {
    it("dibuja rango, anterior, posición con aria-current y siguiente", () => {
      const markup = html(
        <Pagination page={1} pageSize={20} total={143} onPageChange={noop} data-testid="pag" />,
      );
      const raiz = etiqueta(markup, "pag");
      expect(raiz.startsWith("<nav")).toBe(true);
      expect(atributo(raiz, "aria-label")).toBe("Paginación");
      expect(clases(raiz)).toEqual(["s-pag"]);
      expect(markup).toContain('<span class="s-pag__info" data-testid="pag-info">1–20 de 143</span>');
      expect(markup).toContain(
        '<span class="s-t-sec" aria-current="page" data-testid="pag-pagina">Página 1 de 8</span>',
      );
      expect(markup).toContain('<div class="s-pag__nav">');

      const anterior = etiqueta(markup, "pag-anterior");
      const siguiente = etiqueta(markup, "pag-siguiente");
      expect(anterior.startsWith("<button")).toBe(true);
      expect(clases(anterior)).toEqual(["s-btn", "s-btn--contorno", "s-btn--sm"]);
      expect(anterior).toContain("disabled");
      expect(siguiente).not.toContain("disabled");
      expect(markup).toMatch(/<\/svg>Anterior<\/button>/);
      expect(markup).toMatch(/>Siguiente<svg/);
    });

    it("calcula el último tramo, acota la página y deja cambiar los textos", () => {
      const ultima = html(<Pagination page={99} pageSize={20} total={143} data-testid="pag" />);
      expect(ultima).toContain(">141–143 de 143</span>");
      expect(ultima).toContain(">Página 8 de 8</span>");
      expect(etiqueta(ultima, "pag-siguiente")).toContain("disabled");
      expect(etiqueta(ultima, "pag-anterior")).not.toContain("disabled");

      const vacia = html(<Pagination page={1} pageSize={20} total={0} data-testid="pag" />);
      expect(vacia).toContain(">0 de 0</span>");
      expect(vacia).toContain(">Página 1 de 1</span>");
      expect(etiqueta(vacia, "pag-anterior")).toContain("disabled");
      expect(etiqueta(vacia, "pag-siguiente")).toContain("disabled");

      const textos = html(
        <Pagination
          page={2}
          pageSize={6}
          total={40}
          previousLabel="Atrás"
          nextLabel="Adelante"
          aria-label="Páginas de alumnos"
          formatRange={({ from, to, total }) => `Mostrando ${from}–${to} de ${total}`}
          formatPage={({ page, pageCount }) => `${page} / ${pageCount}`}
        />,
      );
      expect(textos).toContain('aria-label="Páginas de alumnos"');
      expect(textos).toContain(">Mostrando 7–12 de 40</span>");
      expect(textos).toContain(">2 / 7</span>");
      expect(textos).toContain("Atrás</button>");
      expect(textos).toContain(">Adelante<svg");
    });

    it("el tamaño de página es un Select sm real, con un data-testid por opción", () => {
      const markup = html(
        <Pagination
          page={1}
          pageSize={20}
          total={143}
          pageSizeOptions={[10, 20, 50]}
          pageSizeName="filas"
          data-testid="pag"
        />,
      );
      const tamano = etiqueta(markup, "pag-tamano");
      expect(tamano.startsWith("<select")).toBe(true);
      expect(clases(tamano)).toEqual(["s-select", "s-select--sm"]);
      expect(atributo(tamano, "name")).toBe("filas");
      expect(atributo(tamano, "aria-label")).toBe("Filas por página");
      expect(etiqueta(markup, "pag-tamano-20")).toContain("selected");
      expect(etiqueta(markup, "pag-tamano-50")).not.toContain("selected");
      expect(html(<Pagination page={1} pageSize={20} total={5} />)).not.toContain("<select");
    });

    it("con getPageHref anterior y siguiente son enlaces que andan sin JavaScript", () => {
      const markup = html(
        <Pagination
          page={2}
          pageSize={20}
          total={40}
          getPageHref={(p) => `/studio/auditoria?pagina=${p}`}
          data-testid="pag"
        />,
      );
      const anterior = etiqueta(markup, "pag-anterior");
      const siguiente = etiqueta(markup, "pag-siguiente");
      expect(anterior.startsWith("<a")).toBe(true);
      expect(atributo(anterior, "href")).toBe("/studio/auditoria?pagina=1");
      expect(clases(anterior)).toEqual(["s-btn", "s-btn--contorno", "s-btn--sm"]);
      expect(atributo(siguiente, "href")).toBeNull();
      expect(atributo(siguiente, "aria-disabled")).toBe("true");
    });
  });

  describe("K25 · Collapsible", () => {
    it("cerrado deja el contenido montado, con inert y aria-expanded=false", () => {
      const markup = html(
        <Collapsible title="Membresía" data-testid="seccion">
          <p>Plan: Rutina online</p>
        </Collapsible>,
      );
      expect(clases(etiqueta(markup, "seccion"))).toEqual(["s-colapsa"]);
      const boton = etiqueta(markup, "seccion-disparador");
      const panel = etiqueta(markup, "seccion-panel");
      expect(boton.startsWith("<button")).toBe(true);
      expect(atributo(boton, "type")).toBe("button");
      expect(clases(boton)).toEqual(["s-colapsa__btn"]);
      expect(atributo(boton, "aria-expanded")).toBe("false");
      expect(atributo(boton, "aria-controls")).toBe(atributo(panel, "id"));
      expect(atributo(panel, "aria-labelledby")).toBe(atributo(boton, "id"));
      expect(clases(panel)).toEqual(["s-colapsa__panel"]);
      expect(atributo(panel, "data-abierto")).toBe("false");
      expect(panel).toContain("inert");
      expect(markup).toContain("<div><p>Plan: Rutina online</p></div>");
      expect(markup).toMatch(/<span class="s-t-bs">Membresía<\/span><svg[^>]*class="s-ic s-ic-20"/);
    });

    it("se dibuja abierto en servidor con defaultOpen o con open", () => {
      for (const props of [{ defaultOpen: true }, { open: true }]) {
        const markup = html(
          <Collapsible title="Salud" data-testid="seccion" {...props}>
            <p>Peso corporal</p>
          </Collapsible>,
        );
        expect(atributo(etiqueta(markup, "seccion-disparador"), "aria-expanded")).toBe("true");
        const panel = etiqueta(markup, "seccion-panel");
        expect(atributo(panel, "data-abierto")).toBe("true");
        expect(panel).not.toContain("inert");
        expect(markup).toContain("Peso corporal");
      }
    });

    it("open controlado gana sobre defaultOpen y el título puede ser un nodo", () => {
      const markup = html(
        <Collapsible open={false} defaultOpen title={<strong>Notas</strong>} disabled data-testid="s">
          <p>Texto</p>
        </Collapsible>,
      );
      const boton = etiqueta(markup, "s-disparador");
      expect(atributo(boton, "aria-expanded")).toBe("false");
      expect(boton).toContain("disabled");
      expect(markup).toContain("<strong>Notas</strong><svg");
      expect(markup).not.toContain("s-t-bs");
    });
  });

  describe("contrato de los 16 archivos", () => {
    const fuentes = ARCHIVOS.map((nombre) => {
      const rel = `${DIR_UI}/${nombre}.tsx`;
      return { nombre, rel, src: leer(rel) };
    });

    const hojas = fs
      .readdirSync(path.resolve(process.cwd(), DIR_V3))
      .filter((f) => f.endsWith(".css"))
      .map((f) => leer(`${DIR_V3}/${f}`))
      .join("\n");

    it("están los 16", () => {
      expect(fuentes).toHaveLength(16);
      for (const { src } of fuentes) expect(src.length).toBeGreaterThan(0);
    });

    it("no tienen paleta fija, hexadecimales, dark:, text-[…], emojis ni fixed inset-0", () => {
      const prohibido: Record<string, RegExp> = {
        paletaFija:
          /\b(?:bg|text|border|ring|fill|stroke|from|to|via|divide|outline|decoration|shadow|accent|caret|placeholder)-(?:red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|white|black)(?:-\d{2,3})?\b/,
        hexadecimal: /#[0-9a-fA-F]{3,8}\b/,
        colorLiteral: /\brgba?\(|\bhsla?\(/,
        dark: /\bdark:/,
        textoArbitrario: /\btext-\[/,
        emojiOCaracter: /\p{Extended_Pictographic}|[✕✓✔✗⚠▲▼◀▶←→↑↓⤢×•]/u,
        ventanaAMano: /\bfixed\s+inset-0\b/,
        portal: /\bcreatePortal\b|document\.body/,
      };
      for (const { rel, src } of fuentes) {
        for (const [regla, re] of Object.entries(prohibido)) {
          expect(re.test(src), `${rel} · ${regla}`).toBe(false);
        }
      }
    });

    it("quedan en cero en todas las métricas de deuda visual de Studio v3", () => {
      for (const { rel } of fuentes) {
        expect(medirArchivo(rel), rel).toEqual({});
      }
    });

    it("solo usan clases s-* en sus className (sin utilidades de Tailwind)", () => {
      const utilidad =
        /^(?:(?:sm|md|lg|xl|hover|focus|focus-visible|active|disabled|group-hover):)*(?:flex|grid|block|hidden|inline-flex|inline-block|relative|absolute|sticky|fixed|truncate|sr-only|(?:items|justify|self|content|place)-\w+|rounded(?:-\w+)*|shadow(?:-\w+)*|-?[pm][xytrbl]?-[\d.[]\S*|gap(?:-[xy])?-\S+|(?:min-|max-)?[hw]-\S+|size-\S+|space-[xy]-\S+|text-\S+|font-\S+|bg-\S+|border(?:-\S+)?|ring(?:-\S+)?|opacity-\S+|z-\S+|overflow-\S+|transition(?:-\S+)?|duration-\S+|cursor-\S+|select-\S+)$/;
      for (const { rel, src } of fuentes) {
        const literales = [...sinComentarios(src).matchAll(/"([^"\n]*)"/g)].map((m) => m[1]!);
        for (const literal of literales) {
          const partes = literal.split(/\s+/).filter(Boolean);
          for (const parte of partes) {
            expect(utilidad.test(parte), `${rel} · "${literal}"`).toBe(false);
          }
          // Un literal de clases s-* no mezcla nada que no sea s-*.
          if (partes.some((parte) => /^s-[a-z]/.test(parte))) {
            for (const parte of partes) {
              expect(parte, `${rel} · "${literal}"`).toMatch(
                /^s-[a-z0-9]+(?:-[a-z0-9]+)*(?:__[a-z0-9-]+)?(?:--[a-z0-9-]+)?$/,
              );
            }
          }
        }
      }
    });

    it("toda clase s-* que usan existe en las hojas de ./v3", () => {
      const usadas = new Set<string>();
      for (const { src } of fuentes) {
        for (const m of sinComentarios(src).matchAll(/(?<![\w-])s-[a-z0-9]+(?:-[a-z0-9]+)*(?:__[a-z0-9-]+)?(?:--[a-z0-9-]+)?/g)) {
          usadas.add(m[0]);
        }
      }
      expect(usadas.size).toBeGreaterThan(40);
      const faltan = [...usadas].filter((clase) => {
        const escapada = clase.replace(/[-]/g, "\\-");
        // La clase como tal, o como bloque de sus elementos (`s-colapsa` → `.s-colapsa__btn`).
        return !new RegExp(`\\.${escapada}(?:__|(?![\\w-]))`).test(hojas);
      });
      expect(faltan).toEqual([]);
    });

    it("solo son de cliente los que tienen estado o efectos propios", () => {
      const deCliente = fuentes.filter(({ src }) => /^"use client";/.test(src)).map((f) => f.nombre);
      expect(deCliente.sort()).toEqual(["collapsible", "confirm-dialog", "toast"]);
    });

    it("todos exportan con nombre y ninguno por defecto", () => {
      for (const { rel, src } of fuentes) {
        expect(src, rel).toMatch(/^export (?:const|function) [A-Z]/m);
        expect(src, rel).not.toMatch(/^export default\b/m);
      }
    });

    it("la hoja 11 vive dentro del ámbito, solo con tokens y sin !important", () => {
      const css = leer(`${DIR_V3}/11-componentes-base.css`).replace(/\/\*[\s\S]*?\*\//g, "");
      const selectores = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) =>
        m[1]!.split(",").map((s) => s.trim()),
      );
      expect(selectores.length).toBeGreaterThan(0);
      for (const selector of selectores) {
        expect(selector.startsWith(".theme-studio[data-v3] "), selector).toBe(true);
      }
      expect(css).not.toMatch(/!important/);
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
      for (const m of css.matchAll(/var\((--[\w-]+)/g)) {
        expect(m[1]!.startsWith("--s-"), m[1]).toBe(true);
      }
    });
  });
});
