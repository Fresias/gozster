import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronRight } from "./icons-iniciales";

export interface PageHeaderCrumb {
  label: React.ReactNode;
  /** Sin `href`, la miga es texto. La última siempre es la página actual. */
  href?: string;
  "data-testid"?: string;
}

export interface PageHeaderProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Acciones a la derecha del título. */
  actions?: React.ReactNode;
  /** Migas de la fila superior. */
  breadcrumbs?: ReadonlyArray<PageHeaderCrumb>;
  breadcrumbsLabel?: string;
  /** Ficha de contexto de la fila superior (por ejemplo el período). */
  context?: React.ReactNode;
  /** Nivel del título. Por defecto `h1`. */
  headingLevel?: 1 | 2;
  /** Componente para los enlaces de las migas (por ejemplo `Link` de Next). Por defecto `<a>`. */
  linkComponent?: React.ElementType;
}

/**
 * K18 · Encabezado de página: fila superior opcional (migas y ficha de contexto), título,
 * descripción y acciones a la derecha.
 */
export const PageHeader = React.forwardRef<HTMLDivElement, PageHeaderProps>(
  (
    {
      className,
      title,
      description,
      actions,
      breadcrumbs,
      breadcrumbsLabel = "Ruta",
      context,
      headingLevel = 1,
      linkComponent: LinkComponent = "a",
      children,
      ...props
    },
    ref,
  ) => {
    const Heading = headingLevel === 2 ? "h2" : "h1";
    const hasCrumbs = breadcrumbs !== undefined && breadcrumbs.length > 0;
    const hasContext = context !== undefined && context !== null;
    const hasDescription = description !== undefined && description !== null;
    const hasActions = actions !== undefined && actions !== null;

    return (
      <div ref={ref} className={cn("s-pag-cab", className)} {...props}>
        <div className="s-pag-cab__txt">
          {hasCrumbs || hasContext ? (
            <div className="s-pag-cab__sup">
              {hasCrumbs ? (
                <nav className="s-migas" aria-label={breadcrumbsLabel}>
                  {breadcrumbs.map((crumb, index) => {
                    const isLast = index === breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={index}>
                        {isLast ? (
                          <span aria-current="page" data-testid={crumb["data-testid"]}>
                            {crumb.label}
                          </span>
                        ) : crumb.href ? (
                          <LinkComponent href={crumb.href} data-testid={crumb["data-testid"]}>
                            {crumb.label}
                          </LinkComponent>
                        ) : (
                          <span data-testid={crumb["data-testid"]}>{crumb.label}</span>
                        )}
                        {isLast ? null : <ChevronRight className="s-ic s-ic-16" />}
                      </React.Fragment>
                    );
                  })}
                </nav>
              ) : null}
              {context}
            </div>
          ) : null}
          <Heading className="s-t-d">{title}</Heading>
          {hasDescription ? <p className="s-pag-cab__desc">{description}</p> : null}
          {children}
        </div>
        {hasActions ? <div className="s-pag-cab__acciones">{actions}</div> : null}
      </div>
    );
  },
);

PageHeader.displayName = "PageHeader";
