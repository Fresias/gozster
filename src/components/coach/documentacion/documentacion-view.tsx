"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Collapsible } from "@/components/ui/collapsible";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import { ChevronRight } from "@/components/ui/icons";
import { PageHeader } from "@/components/ui/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Timeline, TimelineItem } from "@/components/ui/timeline";
import { calcularEjemplosDocumentacion } from "@/lib/documentacion-ejemplos";
import {
  FAQ,
  FICHAS,
  GLOSARIO,
  MAPA,
  QUIEN_VE_QUE,
  RECORRIDOS,
  SECCIONES,
  metricasDocumentacion,
} from "./documentacion-contenido";

function Titulo({ id, n, children }: { id: string; n: number; children: React.ReactNode }) {
  return (
    <h2 id={id} className="s-t-title scroll-mt-20 flex items-center gap-3 text-foreground">
      <span className="s-t-label inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-foreground">{n}</span>
      {children}
    </h2>
  );
}

function Ejemplo({ children }: { children: React.ReactNode }) {
  return (
    <Alert variant="info" role="note">
      <p className="s-aviso__desc">
        <span className="s-t-strong">Ejemplo: </span>
        {children}
      </p>
    </Alert>
  );
}

export function DocumentacionView() {
  return <DocumentacionPagina />;
}

export function DocumentacionPagina() {
  const ejemplos = React.useMemo(() => calcularEjemplosDocumentacion(), []);
  const metricas = metricasDocumentacion(ejemplos);

  return (
    <article data-testid="documentacion-pagina" className="mx-auto max-w-5xl space-y-8 pb-16">
      <PageHeader
        title="Documentación de GOZSter"
        description="Cómo se guarda la información y cómo se calcula cada número, explicado sin vueltas."
      />

      <nav aria-label="Índice de la guía" data-testid="documentacion-indice" className="s-indice">
        <ol className="flex min-w-max gap-2">
          {SECCIONES.map((s, i) => (
            <li key={s.id}>
              <a href={`#${s.id}`} className="s-chip s-chip--accion">
                {i + 1}. {s.titulo}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <section className="space-y-3 p-4 lg:p-5">
        <Titulo id="para-que-sirve" n={1}>Para qué sirve esta guía</Titulo>
        <p className="s-t-body max-w-[72ch] text-foreground">Acá ves qué información guarda GOZSter, cómo se conecta entre sí y cómo se calculan los números del Studio.</p>
        <p className="s-t-body max-w-[72ch] text-muted-foreground">Los ejemplos usan alumnos y planes de la demo. Los números de la sección Métricas se calculan en vivo con las mismas cuentas que usa el sistema.</p>
      </section>

      <section className="space-y-4">
        <Titulo id="glosario" n={2}>Glosario rápido</Titulo>
        <dl className="grid gap-3 sm:grid-cols-2">
          {GLOSARIO.map(([t, d]) => (
            <Card key={t} className="space-y-1 p-4 lg:p-5">
              <dt className="s-t-strong text-foreground">{t}</dt>
              <dd className="s-t-body mt-1 text-muted-foreground">{d}</dd>
            </Card>
          ))}
        </dl>
      </section>

      <section className="space-y-4">
        <Titulo id="mapa" n={3}>El mapa de la información</Titulo>
        <p className="s-t-body max-w-[72ch] text-muted-foreground">Cada recuadro es un grupo de datos. Las flechas dicen cómo se conectan.</p>
        <div className="grid gap-4 md:grid-cols-2">
          {MAPA.map((g) => (
            <Card key={g.tema} className="space-y-3 p-4 lg:p-5">
              <h3 className="s-t-label text-subtle-foreground">{g.tema}</h3>
              <div className="flex flex-wrap items-center gap-1.5">
                {g.cajas.map((c, i) => (
                  <React.Fragment key={c}>
                    {i > 0 && <ChevronRight className="s-ic s-ic-16 text-muted-foreground" aria-hidden="true" />}
                    <Chip>{c}</Chip>
                  </React.Fragment>
                ))}
              </div>
              <ul className="s-t-body list-disc space-y-1 pl-5 text-muted-foreground">
                {g.frases.map((f) => <li key={f}>{f}</li>)}
              </ul>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <Titulo id="fichas" n={4}>Fichas</Titulo>
        <div className="grid gap-4 md:grid-cols-2">
          {FICHAS.map((f) => (
            <Card key={f.nombre} className="space-y-2 p-4 lg:p-5">
              <h3 className="s-t-bs text-foreground">{f.nombre}</h3>
              <DescriptionList>
                <DescriptionItem label="Guarda:">{f.guarda}</DescriptionItem>
              </DescriptionList>
              <Ejemplo>{f.ejemplo}</Ejemplo>
              <DescriptionList>
                <DescriptionItem label="Quién lo ve y lo modifica:">{f.quien}</DescriptionItem>
              </DescriptionList>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <Titulo id="recorridos" n={5}>Recorridos paso a paso</Titulo>
        {RECORRIDOS(ejemplos).map((r) => (
          <Card key={r.titulo} className="space-y-3 p-4 lg:p-5">
            <h3 className="s-t-bs text-foreground">{r.titulo}</h3>
            <Timeline>
              {r.pasos.map((p) => <TimelineItem key={p} title={<span className="s-t-body text-muted-foreground">{p}</span>} />)}
            </Timeline>
            <Ejemplo>{r.ejemplo}</Ejemplo>
          </Card>
        ))}
      </section>

      <section className="space-y-4">
        <Titulo id="metricas" n={6}>Métricas</Titulo>
        <div className="grid gap-4 md:grid-cols-2">
          {metricas.map((m) => (
            <Card key={m.nombre} className="space-y-2 p-4 lg:p-5" data-testid="documentacion-metrica">
              <h3 className="s-t-bs text-foreground">{m.nombre}</h3>
              <DescriptionList>
                <DescriptionItem label="Qué significa:">{m.significa}</DescriptionItem>
                <DescriptionItem label="Cómo se calcula:">{m.calculo}</DescriptionItem>
              </DescriptionList>
              <Ejemplo>{m.ejemplo}</Ejemplo>
            </Card>
          ))}
        </div>
      </section>

      <section className="space-y-4">
        <Titulo id="quien-ve-que" n={7}>Quién ve qué</Titulo>
        <Card>
          <Table stacked embedded>
            <TableHeader>
              <TableRow><TableHead>Información</TableHead><TableHead>Alumno</TableHead><TableHead>Entrenador</TableHead><TableHead>Dueño</TableHead></TableRow>
            </TableHeader>
            <TableBody>
              {QUIEN_VE_QUE.map(([dato, a, e, d]) => (
                <TableRow key={dato}>
                  <TableHead scope="row" className="s-tabla__principal text-foreground">{dato}</TableHead>
                  <TableCell data-rot="Alumno" className="text-muted-foreground">{a}</TableCell>
                  <TableCell data-rot="Entrenador" className="text-muted-foreground">{e}</TableCell>
                  <TableCell data-rot="Dueño" className="text-muted-foreground">{d}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      </section>

      <section className="space-y-4">
        <Titulo id="preguntas" n={8}>Preguntas frecuentes</Titulo>
        <div className="space-y-2 p-4 lg:p-5">
          {FAQ.map(([p, r]) => (
            <Card key={p}>
              <Collapsible title={<span className="s-t-strong text-foreground">{p}</span>}>
                <p className="s-t-body max-w-[72ch] px-4 pb-4 text-muted-foreground">{r}</p>
              </Collapsible>
            </Card>
          ))}
        </div>
      </section>
    </article>
  );
}
