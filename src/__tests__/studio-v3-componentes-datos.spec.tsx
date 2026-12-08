import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { ActionBar } from "@/components/ui/action-bar";
import { ButtonGroup, ButtonGroupItem } from "@/components/ui/button-group";
import {
  ChartDataTable,
  ChartFrame,
  ChartLegend,
  ChartTooltip,
  type ChartLegendItem,
} from "@/components/ui/chart-frame";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { CopyField } from "@/components/ui/copy-field";
import { Delta } from "@/components/ui/delta";
import { DescriptionItem, DescriptionList, DescriptionTotal } from "@/components/ui/description-list";
import { Check, ChevronLeft, ChevronRight, Eye } from "@/components/ui/icons";
import { ListRow } from "@/components/ui/list-row";
import { NumberField } from "@/components/ui/number-field";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { Progress, ProgressRing } from "@/components/ui/progress";
import { SettingRow } from "@/components/ui/setting-row";
import { Stepper, StepperContent, type StepperStep } from "@/components/ui/stepper";
import { Timeline, TimelineChange, TimelineItem } from "@/components/ui/timeline";
import { VideoFrame } from "@/components/ui/video-frame";

const RAIZ = path.resolve(__dirname, "../..");
const DIR_UI = path.join(RAIZ, "src/components/ui");
const DIR_V3 = path.join(RAIZ, "src/app/(coach)/studio/v3");

const ARCHIVOS = [
  "description-list",
  "timeline",
  "progress",
  "stepper",
  "chart-frame",
  "number-field",
  "combobox",
  "delta",
  "option-card",
  "setting-row",
  "copy-field",
  "button-group",
  "action-bar",
  "list-row",
  "video-frame",
] as const;

const html = (nodo: React.ReactElement) => renderToStaticMarkup(nodo);

/** Etiquetas de apertura que cumplen el patrón (para leer atributos de un elemento puntual). */
const etiquetas = (marcado: string, patron: RegExp) =>
  (marcado.match(/<[a-z][^>]*>/g) ?? []).filter((etiqueta) => patron.test(etiqueta));

const una = (marcado: string, patron: RegExp) => {
  const halladas = etiquetas(marcado, patron);
  expect(halladas).toHaveLength(1);
  return halladas[0] ?? "";
};

const clasesDe = (marcado: string) =>
  [...marcado.matchAll(/\sclass="([^"]*)"/g)].flatMap((m) => (m[1] ?? "").split(/\s+/).filter(Boolean));

const PASOS: StepperStep[] = [
  { id: "datos", label: "Datos" },
  { id: "actividades", label: "Actividades" },
  { id: "plan", label: "Plan", status: "incomplete" },
  { id: "salud", label: "Salud", status: "skipped" },
  { id: "resumen", label: "Resumen" },
];

const LEYENDA: ChartLegendItem[] = [
  { id: "actual", label: "2026", series: "ink", shape: "line" },
  { id: "anterior", label: "2025", series: "other", shape: "line" },
];

const EJERCICIOS: ComboboxOption[] = [
  { value: "sentadilla", label: "Sentadilla", secondary: "Piernas" },
  { value: "press-banca", label: "Press de banca", secondary: "Pecho" },
  { value: "remo", label: "Remo con barra", disabled: true },
];

const noop = () => {};

describe("Studio v3 · componentes de datos, proceso y apoyo", () => {
  describe("K26 DescriptionList", () => {
    const marcado = html(
      <DescriptionList data-testid="membresia">
        <DescriptionItem label="Plan" data-testid="membresia-plan">
          Rutina online
        </DescriptionItem>
        <DescriptionItem label="Arancel" numeric previous="$ 50.000">
          $ 45.000
        </DescriptionItem>
        <DescriptionItem label="Precio de lista" struck>
          $ 60.000
        </DescriptionItem>
        <DescriptionTotal label="Total" data-testid="membresia-total">
          $ 45.000
        </DescriptionTotal>
      </DescriptionList>,
    );

    it("es un <dl> con pares dt/dd agrupados y deja pasar data-testid", () => {
      expect(marcado).toMatch(/^<dl class="s-datos" data-testid="membresia">/);
      expect(marcado).toContain('<div data-testid="membresia-plan"><dt>Plan</dt><dd>Rutina online</dd></div>');
      expect(marcado.match(/<dt>/g)).toHaveLength(4);
      expect(marcado.match(/<dd/g)).toHaveLength(4);
    });

    it("tacha el valor anterior, lo dice con palabras y marca la cifra", () => {
      expect(marcado).toContain(
        '<dd class="s-t-num"><span class="s-sr">Antes: </span><s class="s-tachado">$ 50.000</s> $ 45.000</dd>',
      );
      expect(marcado).toContain('<s class="s-tachado">$ 60.000</s>');
    });

    it("la fila de total usa s-datos__total con rótulo fuerte y cifra s-t-metric-sm", () => {
      expect(marcado).toContain('<div class="s-datos__total" data-testid="membresia-total">');
      expect(marcado).toContain('<span class="s-t-strong">Total</span>');
      expect(marcado).toContain('<span class="s-t-metric-sm">$ 45.000</span>');
    });

    it("la variante de mosaico (K33) emite s-mosaico y su tope de columnas", () => {
      const mosaico = (columns: 2 | 3 | 4) =>
        html(
          <DescriptionList variant="tiles" columns={columns}>
            <DescriptionItem label="1RM">120 kg</DescriptionItem>
          </DescriptionList>,
        );
      expect(mosaico(2)).toMatch(/^<dl class="s-mosaico">/);
      expect(mosaico(3)).toMatch(/^<dl class="s-mosaico s-mosaico--3">/);
      expect(mosaico(4)).toMatch(/^<dl class="s-mosaico s-mosaico--4">/);
    });
  });

  describe("K27 Timeline", () => {
    const marcado = html(
      <Timeline data-testid="historial" aria-label="Actividad">
        <TimelineItem
          data-testid="historial-1"
          tone="success"
          icon={<Check className="s-ic s-ic-16" />}
          title="Completó el Día 1"
          when="Ayer · 19:42"
          dateTime="2026-12-06T19:42"
        />
        <TimelineItem tone="warning" icon={<Check className="s-ic s-ic-16" />} title="Molestia" />
        <TimelineItem tone="error" icon={<Check className="s-ic s-ic-16" />} title="Pago vencido" />
        <TimelineItem tone="warning" toneLabel="Aviso:" title="Cambio de plan" description="Lo pidió el alumno">
          <TimelineChange from="2 veces" to="3 veces" scope={<span className="s-chip">Desde enero</span>} />
        </TimelineItem>
      </Timeline>,
    );

    it("es un <ol> con ítems, deja pasar data-testid y emite las clases del riel", () => {
      expect(marcado).toMatch(/^<ol class="s-tiempo" data-testid="historial" aria-label="Actividad">/);
      expect(marcado.match(/<li class="s-tiempo__item"/g)).toHaveLength(4);
      expect(marcado).toContain('<li class="s-tiempo__item" data-testid="historial-1">');
      expect(marcado).toContain('<div class="s-t-strong">Completó el Día 1</div>');
      expect(marcado).toContain(
        '<div class="s-tiempo__cuando"><time dateTime="2026-12-06T19:42">Ayer · 19:42</time></div>',
      );
    });

    it("cada tono tiene su marca; la marca es decorativa", () => {
      for (const clase of ["s-tiempo__marca--ok", "s-tiempo__marca--aviso", "s-tiempo__marca--error"]) {
        expect(marcado).toContain(`<span class="s-tiempo__marca ${clase}" aria-hidden="true">`);
      }
    });

    it("sin ícono la marca es un punto del color del tono, y el tono se puede decir con palabras", () => {
      expect(marcado).toContain(
        '<span class="s-tiempo__marca s-tiempo__marca--punto" aria-hidden="true"><span class="s-dot s-dot--aviso"></span></span>',
      );
      expect(marcado).toContain('<span class="s-sr">Aviso: </span>Cambio de plan');
      expect(marcado).toContain('<div class="s-t-sec">Lo pidió el alumno</div>');
    });

    it("el ítem de cambio tacha el valor anterior y nombra los dos valores", () => {
      const cambio = html(<TimelineChange from="$ 40.000" to="$ 45.000" data-testid="cambio" />);
      expect(cambio).toMatch(/^<div class="s-tiempo__cambio" data-testid="cambio">/);
      expect(cambio).toContain('<span class="s-sr">Antes: </span><s class="s-tachado">$ 40.000</s>');
      expect(cambio).toContain('<span class="s-sr">Ahora: </span><span class="s-t-strong">$ 45.000</span>');
      expect(una(cambio, /^<svg/)).toContain('aria-hidden="true"');
      expect(marcado).toContain('<span class="s-chip">Desde enero</span></div>');
    });
  });

  describe("K23 Progress", () => {
    it("la barra es un progressbar con sus valores y el valor escrito", () => {
      const marcado = html(<Progress value={80} aria-label="Tasa de cobro" data-testid="tasa" />);
      const raiz = una(marcado, /role="progressbar"/);
      expect(raiz).toContain('class="s-progreso"');
      expect(raiz).toContain('aria-valuenow="80"');
      expect(raiz).toContain('aria-valuemin="0"');
      expect(raiz).toContain('aria-valuemax="100"');
      expect(raiz).toContain('aria-valuetext="80 %"');
      expect(raiz).toContain('aria-label="Tasa de cobro"');
      expect(raiz).toContain('data-testid="tasa"');
      expect(marcado).toContain('<div class="s-progreso__barra" style="transform:scaleX(0.8)"></div>');
    });

    it("cada tono y la variante invertida emiten su clase", () => {
      const clase = (nodo: React.ReactElement) => una(html(nodo), /role="progressbar"/);
      expect(clase(<Progress value={1} tone="success" />)).toContain('class="s-progreso s-progreso--ok"');
      expect(clase(<Progress value={1} tone="warning" />)).toContain('class="s-progreso s-progreso--aviso"');
      expect(clase(<Progress value={1} tone="error" />)).toContain('class="s-progreso s-progreso--error"');
      expect(clase(<Progress value={1} inverted />)).toContain('class="s-progreso s-progreso--inv"');
    });

    it("respeta mínimo y máximo, y no se sale del rango", () => {
      const raiz = una(html(<Progress value={9} min={0} max={12} valueText="9 de 12 sesiones" />), /progressbar/);
      expect(raiz).toContain('aria-valuenow="9"');
      expect(raiz).toContain('aria-valuemax="12"');
      expect(raiz).toContain('aria-valuetext="9 de 12 sesiones"');
      expect(html(<Progress value={250} />)).toContain('aria-valuenow="100"');
      expect(html(<Progress value={250} />)).toContain("scaleX(1)");
      expect(html(<Progress value={-5} />)).toContain('aria-valuenow="0"');
      expect(html(<Progress value={Number.NaN} />)).toContain("scaleX(0)");
    });

    it("el anillo es un progressbar con pista, valor y el porcentaje escrito", () => {
      const marcado = html(<ProgressRing value={75} aria-label="Adherencia" data-testid="adherencia" />);
      const raiz = una(marcado, /role="progressbar"/);
      expect(raiz).toMatch(/^<span /);
      expect(raiz).toContain('class="s-anillo-marco"');
      expect(raiz).toContain('aria-valuenow="75"');
      expect(raiz).toContain('data-testid="adherencia"');
      expect(una(marcado, /^<svg/)).toContain('class="s-anillo"');
      expect(una(marcado, /^<svg/)).toContain('aria-hidden="true"');
      expect(marcado).toContain('<circle class="s-anillo__pista"');
      expect(marcado).toContain('<circle class="s-anillo__valor"');
      expect(marcado).toContain('<span class="s-t-num" aria-hidden="true">75 %</span>');
    });

    it("el anillo toma el color del tono y el arco sale del valor", () => {
      expect(html(<ProgressRing value={50} tone="success" />)).toContain('class="s-anillo s-serie-ok"');
      expect(html(<ProgressRing value={50} tone="warning" />)).toContain('class="s-anillo s-serie-aviso"');
      expect(html(<ProgressRing value={50} tone="error" />)).toContain('class="s-anillo s-serie-error"');
      expect(html(<ProgressRing value={100} />)).toContain("stroke-dashoffset:0");
      const chico = html(<ProgressRing value={50} size="sm" />);
      expect(chico).toContain('width="32"');
      expect(chico).not.toContain("s-t-num");
      expect(html(<ProgressRing value={50} size="lg" />)).toContain('width="72"');
    });
  });

  describe("K21 Stepper", () => {
    const pasos = html(<Stepper steps={PASOS} current="actividades" aria-label="Alta" data-testid="alta" />);

    it("es un <ol> con un paso actual marcado con aria-current", () => {
      expect(pasos).toMatch(/^<ol class="s-pasos" aria-label="Alta" data-modo="pasos" data-testid="alta">/);
      expect(pasos.match(/<li class="s-paso"/g)).toHaveLength(5);
      expect(pasos.match(/aria-current="step"/g)).toHaveLength(1);
      expect(una(pasos, /data-testid="alta-actividades"/)).toContain('aria-current="step"');
      expect(pasos.match(/<li class="s-paso__linea" aria-hidden="true"><\/li>/g)).toHaveLength(4);
    });

    it("emite los cinco estados: hecho, actual, falta, omitido y pendiente", () => {
      const hecho = una(pasos, /data-testid="alta-datos"/);
      expect(hecho).toContain('data-hecho="true"');
      expect(hecho).toContain('data-estado="hecho"');
      expect(una(pasos, /data-testid="alta-actividades"/)).toContain('data-estado="actual"');
      expect(una(pasos, /data-testid="alta-plan"/)).toContain('data-estado="falta"');
      expect(una(pasos, /data-testid="alta-salud"/)).toContain('data-estado="omitido"');
      expect(una(pasos, /data-testid="alta-resumen"/)).toContain('data-estado="pendiente"');
      expect(pasos.match(/data-hecho="true"/g)).toHaveLength(1);
    });

    it("el paso hecho lleva tilde y el estado se dice con palabras, no solo con color", () => {
      expect(pasos).toMatch(/<span class="s-paso__n"><svg[^>]*class="s-ic s-ic-16"/);
      expect(pasos).toContain('<span class="s-paso__n">2</span><span class="s-paso__txt">Actividades</span>');
      expect(pasos).toContain('<span class="s-sr"> (hecho)</span>');
      expect(pasos).toContain('<span class="s-sr"> (falta completar)</span>');
      expect(pasos).toContain('<span class="s-sr"> (omitido)</span>');
    });

    it("el modo índice enlaza cada paso con su sección y no agrega botones", () => {
      const indice = html(<Stepper mode="index" steps={PASOS} current="plan" data-testid="indice" />);
      expect(indice).toContain('data-modo="indice"');
      expect(indice.match(/<a class="s-paso__enlace"/g)).toHaveLength(5);
      expect(indice).toContain('<a class="s-paso__enlace" href="#datos">');
      expect(una(indice, /href="#plan"/)).toContain('aria-current="step"');
      expect(indice).not.toContain("<button");
      const propio = html(<Stepper mode="index" steps={[{ id: "a", label: "A", href: "/alta#a" }]} />);
      expect(propio).toContain('href="/alta#a"');
    });

    it("el índice pegajoso envuelve la lista en un <nav> con nombre", () => {
      const fijo = html(<Stepper mode="index" sticky steps={PASOS} aria-label="Secciones" />);
      expect(fijo).toMatch(/^<nav class="s-indice" aria-label="Secciones"><ol class="s-pasos" data-modo="indice">/);
    });

    it("el contenido del paso marca el sentido del cambio", () => {
      expect(html(<StepperContent data-testid="vista">x</StepperContent>)).toBe(
        '<div class="s-paso-vista" data-dir="adelante" data-testid="vista">x</div>',
      );
      expect(html(<StepperContent direction="back" />)).toContain('data-dir="atras"');
    });
  });

  describe("K22 ChartFrame", () => {
    const tabla = (
      <ChartDataTable
        caption="Alumnos activos por mes"
        columns={["Mes", "2026", "2025"]}
        rows={[
          ["nov", 37, 29],
          ["dic", 40, 30],
        ]}
      />
    );
    const marcado = html(
      <ChartFrame
        title="Alumnos activos"
        description="Este año contra el anterior"
        legend={LEYENDA}
        table={tabla}
        data-testid="graf-activos"
      >
        <svg viewBox="0 0 560 200" />
      </ChartFrame>,
    );

    it("es una <figure> nombrada por su título, con figcaption y lienzo", () => {
      const raiz = una(marcado, /^<figure/);
      expect(raiz).toContain('class="s-graf"');
      expect(raiz).toContain('data-testid="graf-activos"');
      expect(raiz).toContain('data-entra="true"');
      expect(raiz).toContain('data-estado="listo"');
      const id = /aria-labelledby="([^"]+)"/.exec(raiz)?.[1];
      expect(id).toBeTruthy();
      expect(marcado).toContain(`<h2 id="${id}" class="s-t-bs">Alumnos activos</h2>`);
      expect(marcado).toContain('<figcaption class="s-graf__cab">');
      expect(marcado).toContain('<div class="s-graf__sub">Este año contra el anterior</div>');
      expect(marcado).toContain('<div class="s-graf__lienzo"><svg viewBox="0 0 560 200"></svg></div>');
    });

    it("la leyenda es una lista con una marca por serie", () => {
      expect(marcado).toContain(
        '<ul class="s-leyenda"><li><i class="s-leyenda--linea s-serie-tinta" aria-hidden="true"></i>2026</li>',
      );
      expect(marcado).toContain('<i class="s-leyenda--linea s-serie-otros" aria-hidden="true"></i>2025</li></ul>');
      expect(marcado.indexOf("s-leyenda")).toBeLessThan(marcado.indexOf("</figcaption>"));
    });

    it("la leyenda que filtra usa fichas con aria-pressed y un data-testid por serie", () => {
      const leyenda = html(
        <ChartLegend
          data-testid="series"
          onToggle={noop}
          items={[
            { id: "funcional", label: "Funcional", series: "1" },
            { id: "boxeo", label: "Boxeo", series: "2", active: false },
          ]}
        />,
      );
      expect(leyenda).toMatch(/^<ul class="s-leyenda" data-testid="series">/);
      const funcional = una(leyenda, /data-testid="series-funcional"/);
      expect(funcional).toMatch(/^<button type="button" class="s-chip s-chip--accion" aria-pressed="true"/);
      expect(una(leyenda, /data-testid="series-boxeo"/)).toContain('aria-pressed="false"');
      expect(leyenda).toContain('<i class="s-serie-1" aria-hidden="true"></i>Funcional');
    });

    it("la tabla equivalente queda detrás de «Ver como tabla», sin JavaScript", () => {
      expect(marcado).toContain('<details><summary class="s-btn s-btn--fantasma s-btn--sm">Ver como tabla</summary>');
      expect(marcado).toContain('<div class="s-tabla-marco"><table class="s-tabla s-tabla--compacta">');
      expect(marcado).toContain('<caption class="s-sr">Alumnos activos por mes</caption>');
      expect(marcado).toContain('<th scope="col">Mes</th><th scope="col" class="s-num">2026</th>');
      expect(marcado).toContain('<tr><td>dic</td><td class="s-num">40</td><td class="s-num">30</td></tr>');
    });

    it("la tabla puede quedar solo para el lector de pantalla", () => {
      const oculto = html(
        <ChartFrame title="Ingresos" table={tabla} tableMode="sr-only">
          <svg />
        </ChartFrame>,
      );
      expect(oculto).not.toContain("<details>");
      expect(oculto).toContain('<div class="s-sr"><table class="s-tabla s-tabla--compacta">');
    });

    it("con cifra o acciones en la cabecera, la leyenda baja de renglón", () => {
      const conCifra = html(
        <ChartFrame title="Ingresos" titleAs="h3" metric="$ 800.000" actions={<span>Período</span>} legend={LEYENDA} />,
      );
      expect(conCifra).toContain('class="s-t-bs">Ingresos</h3>');
      expect(conCifra).toContain('<span class="s-t-metric-sm">$ 800.000</span><span>Período</span></figcaption>');
      expect(conCifra.indexOf("s-leyenda")).toBeGreaterThan(conCifra.indexOf("</figcaption>"));
    });

    it("estado de carga: esqueleto en el lienzo, anunciado, sin tabla ni animación de entrada", () => {
      const carga = html(
        <ChartFrame title="Ingresos" state="loading" table={tabla}>
          <svg />
        </ChartFrame>,
      );
      const raiz = una(carga, /^<figure/);
      expect(raiz).toContain('aria-busy="true"');
      expect(raiz).toContain('data-estado="carga"');
      expect(raiz).not.toContain("data-entra");
      expect(carga).toContain(
        '<div class="s-graf__lienzo" role="status"><span class="s-esq" aria-hidden="true"></span><span class="s-sr">Cargando gráfico…</span></div>',
      );
      expect(carga).not.toContain("<details>");
      expect(carga).not.toContain("<svg></svg>");
    });

    it("estado vacío: mensaje compacto con textos por defecto sobreescribibles", () => {
      const vacio = html(<ChartFrame title="Ingresos" state="empty" />);
      expect(una(vacio, /^<figure/)).toContain('data-estado="vacio"');
      expect(vacio).toContain('<div class="s-vacio s-vacio--compacto"><span class="s-vacio__ic">');
      expect(vacio).toContain('<div class="s-vacio__titulo">Todavía no hay datos</div>');
      const propio = html(<ChartFrame title="Ingresos" state="empty" emptyTitle="Sin cobros" emptyText={null} />);
      expect(propio).toContain('<div class="s-vacio__titulo">Sin cobros</div>');
      expect(propio).not.toContain("s-vacio__texto");
    });

    it("estado de error: alerta con acción para reintentar", () => {
      const error = html(
        <ChartFrame title="Ingresos" state="error" errorAction={<button type="button">Reintentar</button>} />,
      );
      expect(una(error, /^<figure/)).toContain('data-estado="error"');
      expect(error).toContain('<div class="s-vacio s-vacio--compacto" role="alert">');
      expect(error).toContain('<div class="s-vacio__titulo">No pudimos cargar el gráfico</div>');
      expect(error).toContain('<div class="s-vacio__accion"><button type="button">Reintentar</button></div>');
    });

    it("el cuadro flotante se ubica dentro del lienzo", () => {
      const tip = html(<ChartTooltip x={120} y={40} label="dic · 2026" value="40" data-testid="tip" />);
      expect(tip).toBe(
        '<div role="tooltip" class="s-graf__tip" style="left:120px;top:40px" data-testid="tip">dic · 2026<b>40</b></div>',
      );
    });
  });

  describe("K34 NumberField", () => {
    it("es un <input> de texto con inputMode, y los atributos nativos y data-testid van al input", () => {
      const marcado = html(
        <NumberField defaultValue="90" unit="s" aria-label="Descanso" name="descanso" data-testid="descanso" />,
      );
      expect(marcado).toMatch(/^<div class="s-numero" data-testid="descanso-marco">/);
      const input = una(marcado, /^<input/);
      expect(input).toContain('type="text"');
      expect(input).toContain('inputMode="numeric"');
      expect(input).toContain('aria-label="Descanso"');
      expect(input).toContain('name="descanso"');
      expect(input).toContain('value="90"');
      expect(input).toContain('data-testid="descanso"');
      expect(marcado).toContain('<span class="s-numero__un">s</span>');
      expect(marcado).not.toContain("<button");
    });

    it("la variante con botones nombra «Restar» y «Sumar», sobreescribibles", () => {
      const marcado = html(<NumberField steppers defaultValue="4" aria-label="Series" data-testid="series" />);
      const botones = etiquetas(marcado, /^<button/);
      expect(botones).toHaveLength(2);
      expect(botones[0]).toContain('class="s-numero__btn"');
      expect(botones[0]).toContain('type="button"');
      expect(botones[0]).toContain('aria-label="Restar"');
      expect(botones[0]).toContain('data-testid="series-restar"');
      expect(botones[1]).toContain('aria-label="Sumar"');
      expect(botones[1]).toContain('data-testid="series-sumar"');
      expect(marcado.indexOf("series-restar")).toBeLessThan(marcado.indexOf("<input"));
      expect(marcado.indexOf("series-sumar")).toBeGreaterThan(marcado.indexOf("<input"));
      const propio = html(<NumberField steppers decrementLabel="Una serie menos" incrementLabel="Una serie más" />);
      expect(propio).toContain('aria-label="Una serie menos"');
      expect(propio).toContain('aria-label="Una serie más"');
    });

    it("la variante a la derecha y el salto decimal cambian clase e inputMode", () => {
      const marcado = html(<NumberField align="end" step={2.5} unit="kg" aria-label="Peso" />);
      expect(marcado).toMatch(/^<div class="s-numero s-numero--der">/);
      expect(una(marcado, /^<input/)).toContain('inputMode="decimal"');
    });

    it("marca el error en el marco y en el input, y bloquea los botones si no se puede editar", () => {
      const invalido = html(<NumberField invalid aria-label="Series" />);
      expect(invalido).toMatch(/^<div class="s-numero" aria-invalid="true">/);
      expect(una(invalido, /^<input/)).toContain('aria-invalid="true"');
      const bloqueado = html(<NumberField steppers disabled aria-label="Series" />);
      expect(una(bloqueado, /^<input/)).toContain('disabled=""');
      for (const boton of etiquetas(bloqueado, /^<button/)) expect(boton).toContain('disabled=""');
    });

    it("puede envolver otro control que dibuje el input", () => {
      const marcado = html(
        <NumberField steppers unit="kg" control={<input type="number" data-testid="borrador" />} />,
      );
      expect(etiquetas(marcado, /^<input/)).toHaveLength(1);
      expect(marcado).toContain('<input type="number" data-testid="borrador"/><span class="s-numero__un">kg</span>');
    });
  });

  describe("K35 Combobox", () => {
    const cerrado = html(
      <Combobox
        options={EJERCICIOS}
        defaultValue="sentadilla"
        allowNone
        name="ejercicio"
        aria-label="Ejercicio"
        data-testid="ejercicio"
      />,
    );
    const abierto = html(
      <Combobox options={EJERCICIOS} defaultValue="press-banca" defaultOpen data-testid="ejercicio" />,
    );

    it("el disparador es un botón con aspecto de Select que muestra lo elegido", () => {
      expect(cerrado).toMatch(/^<div class="s-combo">/);
      const disparador = una(cerrado, /^<button/);
      expect(disparador).toContain('type="button"');
      expect(disparador).toContain('class="s-select"');
      expect(disparador).toContain('aria-haspopup="listbox"');
      expect(disparador).toContain('aria-expanded="false"');
      expect(disparador).toContain('aria-label="Ejercicio"');
      expect(disparador).toContain('data-testid="ejercicio"');
      expect(cerrado).toMatch(/<span id="[^"]+">Sentadilla<\/span><\/button>/);
      expect(cerrado).toContain('<input type="hidden" name="ejercicio" value="sentadilla"/>');
    });

    it("el campo de búsqueda es el combobox y controla la lista", () => {
      const buscar = una(cerrado, /role="combobox"/);
      expect(buscar).toMatch(/^<input/);
      expect(buscar).toContain('class="s-input"');
      expect(buscar).toContain('aria-expanded="false"');
      expect(buscar).toContain('aria-autocomplete="list"');
      expect(buscar).toContain('aria-label="Buscar"');
      expect(buscar).toContain('data-testid="ejercicio-buscar"');
      expect(buscar).not.toContain("aria-activedescendant");
      const lista = una(cerrado, /role="listbox"/);
      const idLista = /id="([^"]+)"/.exec(lista)?.[1];
      expect(idLista).toBeTruthy();
      expect(buscar).toContain(`aria-controls="${idLista}"`);
      expect(una(cerrado, /^<button/)).toContain(`aria-controls="${idLista}"`);
      expect(lista).toContain('class="s-combo__lista"');
      expect(lista).toContain('aria-label="Ejercicio"');
    });

    it("cerrado, el panel queda montado y oculto, dentro del componente (sin portal)", () => {
      const panel = una(cerrado, /data-testid="ejercicio-panel"/);
      expect(panel).toContain('class="s-menu s-combo__panel"');
      expect(panel).toContain('hidden=""');
      expect(cerrado.endsWith("</div></div></div>")).toBe(true);
    });

    it("cada opción es un option con su data-testid; la elegida lleva marca y aria-selected", () => {
      const opciones = etiquetas(cerrado, /role="option"/);
      expect(opciones).toHaveLength(4);
      expect(opciones[0]).toContain('data-testid="ejercicio-ninguno"');
      expect(opciones[0]).toContain('aria-selected="false"');
      const elegida = una(cerrado, /data-testid="ejercicio-sentadilla"/);
      expect(elegida).toMatch(/^<li /);
      expect(elegida).toContain('class="s-menu__item"');
      expect(elegida).toContain('aria-selected="true"');
      expect(una(cerrado, /data-testid="ejercicio-remo"/)).toContain('aria-disabled="true"');
      expect(cerrado).toContain('<span class="s-fila__txt">Sentadilla</span><span class="s-fila__meta">Piernas</span><svg');
      expect(cerrado.match(/<svg[^>]*class="s-ic s-ic-16"/g)).toHaveLength(2);
    });

    it("abierto, aria-activedescendant apunta a la opción elegida", () => {
      expect(una(abierto, /^<button/)).toContain('aria-expanded="true"');
      expect(una(abierto, /data-testid="ejercicio-panel"/)).not.toContain("hidden");
      const buscar = una(abierto, /role="combobox"/);
      expect(buscar).toContain('aria-expanded="true"');
      const activo = /aria-activedescendant="([^"]+)"/.exec(buscar)?.[1];
      expect(activo).toBeTruthy();
      const opcion = una(abierto, /data-activo="true"/);
      expect(opcion).toContain(`id="${activo}"`);
      expect(opcion).toContain('data-testid="ejercicio-press-banca"');
    });

    it("sin valor muestra el texto de ayuda; sin opciones, el mensaje de sin resultados", () => {
      const vacio = html(<Combobox options={[]} defaultOpen placeholder="Elegí un ejercicio" data-testid="e" />);
      const disparador = una(vacio, /^<button/);
      expect(disparador).toContain('data-vacio="true"');
      expect(vacio).toContain(">Elegí un ejercicio</span></button>");
      expect(vacio).toContain('<div role="status"><div class="s-combo__vacio" data-testid="e-vacio">Sin resultados</div></div>');
      expect(una(vacio, /role="combobox"/)).not.toContain("aria-activedescendant");
      expect(html(<Combobox options={EJERCICIOS} />)).toContain(">Elegir…</span></button>");
    });

    it("tamaños y error salen por propiedad", () => {
      expect(una(html(<Combobox options={[]} size="sm" />), /^<button/)).toContain('class="s-select s-select--sm"');
      expect(una(html(<Combobox options={[]} size="lg" />), /^<button/)).toContain('class="s-select s-select--lg"');
      expect(una(html(<Combobox options={[]} invalid />), /^<button/)).toContain('aria-invalid="true"');
      expect(una(html(<Combobox options={[]} disabled />), /^<button/)).toContain('disabled=""');
    });
  });

  describe("K39 Delta", () => {
    it("sube: flecha, clase de éxito y el sentido dicho con palabras", () => {
      const marcado = html(<Delta value={2.5} unit="kg" data-testid="var-1rm" />);
      expect(marcado).toMatch(/^<span class="s-var s-var--sube" data-direction="up" data-testid="var-1rm">/);
      expect(una(marcado, /^<svg/)).toContain('class="s-ic s-ic-16"');
      expect(una(marcado, /^<svg/)).toContain('aria-hidden="true"');
      expect(marcado).toContain('<span class="s-sr">sube </span><span>2,5 kg</span>');
    });

    it("baja: flecha, clase de peligro y valor absoluto", () => {
      const marcado = html(<Delta value={-5} />);
      expect(marcado).toMatch(/^<span class="s-var s-var--baja" data-direction="down">/);
      expect(etiquetas(marcado, /^<svg/)).toHaveLength(1);
      expect(marcado).toContain('<span class="s-sr">baja </span><span>5</span>');
    });

    it("cero: neutro, sin ícono, y se lee «sin cambios»", () => {
      const marcado = html(<Delta value={0} />);
      expect(marcado).toBe(
        '<span class="s-var" data-direction="flat"><span class="s-sr">sin cambios </span><span aria-hidden="true">0</span></span>',
      );
      expect(html(<Delta value={Number.NaN} />)).toContain('data-direction="flat"');
    });

    it("las flechas de subir y bajar son distintas: el sentido no depende del color", () => {
      const flecha = (valor: number) => /<svg[^>]*>(.*?)<\/svg>/.exec(html(<Delta value={valor} />))?.[1];
      expect(flecha(1)).toBeTruthy();
      expect(flecha(1)).not.toBe(flecha(-1));
    });

    it("invierte el color cuando bajar es lo bueno, sin cambiar flecha ni texto", () => {
      const marcado = html(
        <Delta value={-3} invertTone labels={{ down: "bajó" }}>
          3 días
        </Delta>,
      );
      expect(marcado).toMatch(/^<span class="s-var s-var--sube" data-direction="down">/);
      expect(marcado).toContain('<span class="s-sr">bajó </span><span>3 días</span>');
    });
  });

  describe("K30 OptionCard", () => {
    const marcado = html(
      <OptionCardGroup columns={2} aria-label="Medio de pago" data-testid="medio">
        <OptionCard
          name="mp"
          value="transferencia"
          title="Transferencia"
          description="Se acredita al confirmar el comprobante."
          defaultChecked
          data-testid="medio-transferencia"
        />
        <OptionCard name="mp" value="efectivo" title="Efectivo" data-testid="medio-efectivo" disabled />
      </OptionCardGroup>,
    );

    it("el grupo emite radiogroup y la grilla de una o dos columnas", () => {
      expect(marcado).toMatch(
        /^<div role="radiogroup" class="s-opciones s-opciones--2" aria-label="Medio de pago" data-testid="medio">/,
      );
      expect(html(<OptionCardGroup />)).toBe('<div role="radiogroup" class="s-opciones"></div>');
      expect(html(<OptionCardGroup type="checkbox" />)).toBe('<div role="group" class="s-opciones"></div>');
    });

    it("cada tarjeta es un <label> con un radio nativo adentro, que recibe los atributos", () => {
      expect(marcado.match(/<label class="s-opcion">/g)).toHaveLength(2);
      const radio = una(marcado, /data-testid="medio-transferencia"/);
      expect(radio).toMatch(/^<input/);
      expect(radio).toContain('type="radio"');
      expect(radio).toContain('class="s-radio"');
      expect(radio).toContain('name="mp"');
      expect(radio).toContain('value="transferencia"');
      expect(radio).toContain('checked=""');
      expect(una(marcado, /data-testid="medio-efectivo"/)).toContain('disabled=""');
      expect(marcado).toContain(
        '<span class="s-opcion__txt"><span class="s-opcion__tit">Transferencia</span><span class="s-opcion__det">Se acredita al confirmar el comprobante.</span></span></label>',
      );
    });

    it("la variante de casilla usa un checkbox nativo", () => {
      const casilla = una(html(<OptionCard type="checkbox" title="Boxeo" name="act" />), /^<input/);
      expect(casilla).toContain('type="checkbox"');
      expect(casilla).toContain('class="s-check"');
    });

    it("despliega su contenido propio solo cuando está elegida", () => {
      const elegida = html(
        <OptionCard title="Cuotas" checked readOnly>
          Cantidad de cuotas
        </OptionCard>,
      );
      expect(elegida).toContain('</label><div class="s-opcion__mas">Cantidad de cuotas</div>');
      const sinElegir = html(
        <OptionCard title="Cuotas" checked={false} readOnly>
          Cantidad de cuotas
        </OptionCard>,
      );
      expect(sinElegir).not.toContain("s-opcion__mas");
    });
  });

  describe("K31 SettingRow", () => {
    const marcado = html(
      <SettingRow
        icon={Eye}
        title="Mostrar cargas al alumno"
        description="Ve el peso sugerido en cada serie."
        name="mostrar_cargas"
        defaultChecked
        data-testid="ajuste-cargas"
      />,
    );

    it("toda la fila es un <label> con ícono de 20, título y descripción", () => {
      expect(marcado).toMatch(/^<label class="s-ajuste"><svg/);
      expect(una(marcado, /^<svg/)).toContain('class="s-ic s-ic-20"');
      expect(marcado).toMatch(/<span id="[^"]+" class="s-ajuste__tit">Mostrar cargas al alumno<\/span>/);
      expect(marcado).toMatch(/<span id="[^"]+" class="s-ajuste__det">Ve el peso sugerido en cada serie.<\/span>/);
    });

    it("el control es una casilla nativa con rol de interruptor, nombrada por el título", () => {
      const control = una(marcado, /^<input/);
      expect(control).toContain('type="checkbox"');
      expect(control).toContain('role="switch"');
      expect(control).toContain('class="s-switch"');
      expect(control).toContain('name="mostrar_cargas"');
      expect(control).toContain('checked=""');
      expect(control).toContain('data-testid="ajuste-cargas"');
      const idTitulo = /<span id="([^"]+)" class="s-ajuste__tit">/.exec(marcado)?.[1];
      const idDetalle = /<span id="([^"]+)" class="s-ajuste__det">/.exec(marcado)?.[1];
      expect(control).toContain(`aria-labelledby="${idTitulo}"`);
      expect(control).toContain(`aria-describedby="${idDetalle}"`);
    });

    it("la variante de casilla no lleva rol de interruptor ni descripción vacía", () => {
      const control = una(html(<SettingRow control="checkbox" title="RPE obligatorio" />), /^<input/);
      expect(control).toContain('class="s-check"');
      expect(control).not.toContain("role=");
      expect(control).not.toContain("aria-describedby");
    });

    it("acepta otro control en lugar del propio", () => {
      const propio = html(
        <SettingRow title="Avisos">
          <input type="checkbox" className="s-switch" data-testid="otro" />
        </SettingRow>,
      );
      expect(etiquetas(propio, /^<input/)).toHaveLength(1);
      expect(propio).toContain('data-testid="otro"');
    });
  });

  describe("K36 CopyField", () => {
    const marcado = html(<CopyField value="gozster.app/alta/8f3k-21xq" copyLabel="Copiar enlace" data-testid="enlace" />);

    it("muestra el valor seleccionable y deja pasar data-testid", () => {
      expect(marcado).toMatch(/^<div class="s-copia" data-testid="enlace">/);
      expect(marcado).toContain('<span class="s-copia__val">gozster.app/alta/8f3k-21xq</span>');
      expect(html(<CopyField value="abc-123">Código: abc-123</CopyField>)).toContain(
        '<span class="s-copia__val">Código: abc-123</span>',
      );
    });

    it("el botón de copiar es de solo ícono y tiene nombre accesible", () => {
      const boton = una(marcado, /^<button/);
      expect(boton).toContain('type="button"');
      expect(boton).toContain('class="s-icon-btn"');
      expect(boton).toContain('aria-label="Copiar enlace"');
      expect(boton).toContain('data-testid="enlace-copiar"');
      expect(boton).not.toContain("data-hecho");
      expect(una(html(<CopyField value="x" />), /^<button/)).toContain('aria-label="Copiar"');
    });

    it("tiene una región viva, vacía hasta que se copia", () => {
      expect(marcado).toContain('<span class="s-sr" role="status" aria-live="polite"></span></div>');
    });

    it("copia con el portapapeles del navegador", () => {
      const fuente = fs.readFileSync(path.join(DIR_UI, "copy-field.tsx"), "utf8");
      expect(fuente).toContain("navigator.clipboard.writeText(value)");
      expect(fuente).not.toContain("execCommand");
    });
  });

  describe("K37 ButtonGroup", () => {
    const marcado = html(
      <ButtonGroup aria-label="Semana" data-testid="nav-semana">
        <ButtonGroupItem aria-label="Semana anterior" data-testid="nav-semana-anterior">
          <ChevronLeft className="s-ic s-ic-16" />
        </ButtonGroupItem>
        <ButtonGroupItem data-testid="nav-semana-hoy">Hoy</ButtonGroupItem>
        <ButtonGroupItem aria-label="Semana siguiente" type="submit" disabled>
          <ChevronRight className="s-ic s-ic-16" />
        </ButtonGroupItem>
      </ButtonGroup>,
    );

    it("es un grupo con nombre cuyas partes son botones nativos hijos directos", () => {
      expect(marcado).toMatch(
        /^<div role="group" class="s-grupo-btn" aria-label="Semana" data-testid="nav-semana"><button /,
      );
      const botones = etiquetas(marcado, /^<button/);
      expect(botones).toHaveLength(3);
      expect(botones[0]).toBe('<button type="button" aria-label="Semana anterior" data-testid="nav-semana-anterior">');
      expect(botones[1]).toBe('<button type="button" data-testid="nav-semana-hoy">');
      expect(botones[2]).toContain('type="submit"');
      expect(botones[2]).toContain('disabled=""');
    });

    it("no marca ninguna opción como elegida", () => {
      expect(marcado).not.toMatch(/aria-(pressed|selected|checked)/);
    });
  });

  describe("K48 ActionBar", () => {
    const marcado = html(
      <ActionBar message="Cambios sin guardar" aria-label="Acciones de la rutina" data-testid="pie-rutina">
        <button type="button" className="s-btn s-btn--fantasma">
          Descartar
        </button>
        <button type="submit" className="s-btn s-btn--primario">
          Guardar
        </button>
      </ActionBar>,
    );

    it("dibuja la zona de mensaje y después las acciones, como hijas directas", () => {
      expect(marcado).toBe(
        '<div class="s-acciones" aria-label="Acciones de la rutina" data-testid="pie-rutina">' +
          '<span class="s-acciones__msj" role="status" aria-live="polite">Cambios sin guardar</span>' +
          '<button type="button" class="s-btn s-btn--fantasma">Descartar</button>' +
          '<button type="submit" class="s-btn s-btn--primario">Guardar</button></div>',
      );
    });

    it("sin mensaje, la región viva queda vacía y mantiene las acciones a la derecha", () => {
      expect(html(<ActionBar />)).toBe(
        '<div class="s-acciones"><span class="s-acciones__msj" role="status" aria-live="polite"></span></div>',
      );
    });
  });

  describe("K29 ListRow", () => {
    it("sin acción propia es un <div> con título, detalle, metadato y acción final", () => {
      const marcado = html(
        <ListRow
          data-testid="fila-press"
          leading={<span className="s-avatar">LG</span>}
          title="Press de banca"
          detail="Pecho · RPE 8"
          meta="4 × 8"
          trailing={<button type="button">Quitar</button>}
        />,
      );
      expect(marcado).toBe(
        '<div class="s-fila" data-testid="fila-press"><span class="s-avatar">LG</span>' +
          '<span class="s-fila__txt"><span class="s-fila__tit">Press de banca</span>' +
          '<span class="s-fila__det">Pecho · RPE 8</span></span>' +
          '<span class="s-fila__meta">4 × 8</span><button type="button">Quitar</button></div>',
      );
    });

    it("con href es un enlace y con onClick un botón, los dos con contenido de frase", () => {
      const enlace = html(<ListRow href="/studio/alumnos/1" title="Lucía Gómez" chevron />);
      expect(enlace).toMatch(/^<a class="s-fila" href="\/studio\/alumnos\/1">/);
      expect(una(enlace, /^<svg/)).toContain('aria-hidden="true"');
      const boton = html(<ListRow onClick={noop} title="Lucía Gómez" data-testid="fila-lucia" />);
      expect(boton).toMatch(/^<button type="button" class="s-fila" data-testid="fila-lucia">/);
      expect(boton).not.toContain("<div");
      expect(html(<ListRow as="button" type="submit" title="Enviar" />)).toMatch(/^<button type="submit"/);
    });

    it("los tres altos y el estado elegida salen por propiedad", () => {
      expect(html(<ListRow size="compact" title="A" />)).toMatch(/^<div class="s-fila s-fila--compacta">/);
      expect(html(<ListRow size="double" title="A" />)).toMatch(/^<div class="s-fila s-fila--doble">/);
      expect(html(<ListRow selected title="A" />)).toMatch(/^<div class="s-fila" aria-current="true">/);
      expect(html(<ListRow title="A" />)).not.toContain("aria-current");
    });
  });

  describe("K51 VideoFrame", () => {
    const marcado = html(
      <VideoFrame caption="Sentadilla búlgara · técnica" onPlay={noop} onStop={noop} data-testid="video-tecnica">
        <video src="/tecnica.mp4" poster="/portada.jpg" />
      </VideoFrame>,
    );

    it("dibuja el medio, el botón de reproducir con nombre y el rótulo", () => {
      expect(marcado).toMatch(/^<div class="s-video" data-testid="video-tecnica"><video src="\/tecnica.mp4" poster="\/portada.jpg"><\/video>/);
      const reproducir = una(marcado, /s-video__play/);
      expect(reproducir).toMatch(/^<button type="button"/);
      expect(reproducir).toContain('aria-label="Reproducir"');
      expect(reproducir).toContain('data-testid="video-tecnica-reproducir"');
      expect(marcado).toContain('<span class="s-video__rot">Sentadilla búlgara · técnica</span></div>');
    });

    it("«Detener» es un botón de ícono con nombre accesible", () => {
      const detener = una(marcado, /s-video__detener/);
      expect(detener).toContain('class="s-icon-btn s-icon-btn--contorno s-video__detener"');
      expect(detener).toContain('aria-label="Detener"');
      expect(detener).toContain('data-testid="video-tecnica-detener"');
    });

    it("sin manejadores no dibuja botones; los nombres se pueden cambiar", () => {
      expect(html(<VideoFrame caption="Técnica" />)).toBe(
        '<div class="s-video"><span class="s-video__rot">Técnica</span></div>',
      );
      expect(html(<VideoFrame onPlay={noop} playLabel="Ver técnica" />)).toContain('aria-label="Ver técnica"');
    });

    it("sin video: marco hundido con ícono y una frase", () => {
      const vacio = html(<VideoFrame empty onPlay={noop} data-testid="video-vacio" />);
      expect(vacio).toMatch(/^<div class="s-video s-video--vacio" data-testid="video-vacio">/);
      expect(vacio).toContain('<div class="s-vacio s-vacio--compacto"><svg');
      expect(vacio).toContain('<span class="s-vacio__texto">Todavía no hay video</span>');
      expect(vacio).not.toContain("<button");
    });
  });

  describe("requisitos comunes (K0)", () => {
    const fuentes = ARCHIVOS.map((nombre) => ({
      nombre,
      texto: fs.readFileSync(path.join(DIR_UI, `${nombre}.tsx`), "utf8"),
    }));

    const PALETA_FIJA =
      /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|shadow|decoration|accent|caret|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)\b/;

    it.each(fuentes)("$nombre · no trae paleta fija, hexadecimales, dark:, text-[…], emojis ni fixed inset-0", ({ texto }) => {
      expect(texto).not.toMatch(PALETA_FIJA);
      expect(texto).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(texto).not.toMatch(/\bdark:/);
      expect(texto).not.toMatch(/text-\[/);
      expect(texto).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(texto).not.toMatch(/fixed\s+inset-0/);
      expect(texto).not.toMatch(/createPortal|document\.body/);
    });

    it.each(fuentes)("$nombre · exporta con nombre y declara displayName", ({ texto }) => {
      expect(texto).not.toMatch(/export default/);
      const componentes = [...texto.matchAll(/export const (\w+) = React\.forwardRef/g)].map((m) => m[1]);
      expect(componentes.length).toBeGreaterThan(0);
      for (const componente of componentes) expect(texto).toContain(`${componente}.displayName = "${componente}";`);
    });

    it("solo llevan \"use client\" los que tienen estado, efectos o manejadores propios", () => {
      const cliente = fuentes.filter((f) => f.texto.startsWith('"use client";')).map((f) => f.nombre);
      expect(cliente.sort()).toEqual(["combobox", "copy-field", "number-field"]);
      for (const { nombre, texto } of fuentes) {
        if (cliente.includes(nombre)) continue;
        expect(texto, nombre).not.toMatch(/\buse(State|Effect|Ref|Reducer|LayoutEffect)\b/);
      }
    });

    it("todas las clases que emiten son s-* y existen en las hojas de Studio v3", () => {
      const css = fs
        .readdirSync(DIR_V3)
        .filter((archivo) => archivo.endsWith(".css"))
        .map((archivo) => fs.readFileSync(path.join(DIR_V3, archivo), "utf8"))
        .join("\n");
      const definidas = new Set([...css.matchAll(/\.(s-[a-z0-9]+(?:(?:--|__|-)[a-z0-9]+)*)/g)].map((m) => m[1]));
      expect(definidas.size).toBeGreaterThan(100);

      const tabla = <ChartDataTable caption="c" columns={["a", "b"]} rows={[["x", 1]]} />;
      const galeria = [
        <DescriptionList key="dl">
          <DescriptionItem label="a" numeric previous="1" struck>
            2
          </DescriptionItem>
          <DescriptionTotal label="t">3</DescriptionTotal>
        </DescriptionList>,
        <DescriptionList key="dl4" variant="tiles" columns={4} />,
        <DescriptionList key="dl3" variant="tiles" columns={3} />,
        <Timeline key="tl">
          <TimelineItem tone="success" icon={<Check className="s-ic s-ic-16" />} title="a" when="b" description="c" />
          <TimelineItem tone="warning" icon={<Check className="s-ic s-ic-16" />} title="a" />
          <TimelineItem tone="error" icon={<Check className="s-ic s-ic-16" />} title="a" />
          <TimelineItem tone="success" title="a" />
          <TimelineItem tone="warning" title="a" />
          <TimelineItem tone="error" title="a">
            <TimelineChange from="a" to="b" />
          </TimelineItem>
        </Timeline>,
        <Progress key="p1" value={1} tone="success" inverted />,
        <Progress key="p2" value={1} tone="warning" />,
        <Progress key="p3" value={1} tone="error" />,
        <ProgressRing key="r1" value={1} tone="success" />,
        <ProgressRing key="r2" value={1} tone="warning" />,
        <ProgressRing key="r3" value={1} tone="error" />,
        <Stepper key="st" steps={PASOS} current="actividades" />,
        <Stepper key="si" mode="index" sticky steps={PASOS} current="actividades" />,
        <StepperContent key="sc" />,
        <ChartFrame key="c1" title="a" description="b" metric="1" legend={LEYENDA} table={tabla}>
          <ChartTooltip x={0} y={0} label="a" value="1" />
        </ChartFrame>,
        <ChartFrame key="c2" title="a" state="loading" />,
        <ChartFrame key="c3" title="a" state="empty" />,
        <ChartFrame key="c4" title="a" state="error" errorAction="x" table={tabla} tableMode="sr-only" />,
        <ChartFrame key="c5" title="a" table={tabla} tableMode="sr-only" />,
        <ChartLegend
          key="cl"
          onToggle={noop}
          items={(["ink", "1", "2", "3", "4", "other", "success", "warning", "error"] as const).map((series) => ({
            id: series,
            label: series,
            series,
          }))}
        />,
        <NumberField key="n1" steppers unit="kg" align="end" invalid />,
        <Combobox key="cb1" options={EJERCICIOS} defaultValue="remo" allowNone defaultOpen size="sm" />,
        <Combobox key="cb2" options={[]} size="lg" />,
        <Delta key="d1" value={1} />,
        <Delta key="d2" value={-1} />,
        <Delta key="d3" value={0} />,
        <OptionCardGroup key="og" columns={2}>
          <OptionCard title="a" description="b" checked readOnly>
            c
          </OptionCard>
          <OptionCard type="checkbox" title="a" />
        </OptionCardGroup>,
        <SettingRow key="s1" icon={Eye} title="a" description="b" />,
        <SettingRow key="s2" control="checkbox" title="a" />,
        <CopyField key="cf" value="a" />,
        <ButtonGroup key="bg">
          <ButtonGroupItem>a</ButtonGroupItem>
        </ButtonGroup>,
        <ActionBar key="ab" message="a" />,
        <ListRow key="l1" size="compact" title="a" detail="b" meta="c" chevron />,
        <ListRow key="l2" size="double" title="a" selected />,
        <VideoFrame key="v1" caption="a" onPlay={noop} onStop={noop} />,
        <VideoFrame key="v2" empty />,
      ];
      const emitidas = new Set(clasesDe(html(<>{galeria}</>)));
      expect(emitidas.size).toBeGreaterThan(80);

      const ajenas = [...emitidas].filter((clase) => !clase.startsWith("s-"));
      expect(ajenas).toEqual([]);
      const sinRegla = [...emitidas].filter((clase) => !definidas.has(clase));
      expect(sinRegla).toEqual([]);
    });

    it("la hoja de apoyo vive dentro del ámbito, solo con tokens y sin !important", () => {
      const hoja = fs
        .readFileSync(path.join(DIR_V3, "12-componentes-datos.css"), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "");
      const selectores = [...hoja.matchAll(/(?:^|[{}])\s*([^{}@]+)\{/g)].flatMap((m) =>
        (m[1] ?? "").split(",").map((s) => s.trim()),
      );
      expect(selectores.length).toBeGreaterThan(8);
      for (const selector of selectores) expect(selector).toMatch(/^\.theme-studio\[data-v3\] /);
      expect(hoja).not.toMatch(/!important/);
      expect(hoja).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/);
      expect(hoja).not.toMatch(/\b(animation|transition)\s*:/);
    });
  });
});
