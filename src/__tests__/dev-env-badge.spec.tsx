import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DevEnvBadge, resolverEtiquetaEntorno } from "@/components/dev-env-badge";

describe("DevEnvBadge (GOZS-836)", () => {
  it("production, undefined y vacío => null (fail-closed)", () => {
    expect(resolverEtiquetaEntorno("production")).toBeNull();
    expect(resolverEtiquetaEntorno(undefined)).toBeNull();
    expect(resolverEtiquetaEntorno("")).toBeNull();
    expect(renderToStaticMarkup(<DevEnvBadge appEnv="production" />)).toBe("");
    expect(renderToStaticMarkup(<DevEnvBadge appEnv="" />)).toBe("");
  });

  it("preview => DEV · PREVIEW con pointer-events-none", () => {
    expect(resolverEtiquetaEntorno("preview")).toBe("DEV · PREVIEW");
    const html = renderToStaticMarkup(<DevEnvBadge appEnv="preview" />);
    expect(html).toContain('data-testid="dev-env-badge"');
    expect(html).toContain("pointer-events-none");
    expect(html).toContain("DEV · PREVIEW");
  });

  it("development => DEV", () => {
    expect(resolverEtiquetaEntorno("development")).toBe("DEV");
  });

  describe("SHA corto (GOZS-1084)", () => {
    it("preview + SHA => DEV · PREVIEW · <sha7> con pointer-events-none", () => {
      expect(resolverEtiquetaEntorno("preview", "17ec9233abcd")).toBe("DEV · PREVIEW · 17ec923");
      const html = renderToStaticMarkup(<DevEnvBadge appEnv="preview" commitSha="17ec9233abcd" />);
      expect(html).toContain("pointer-events-none");
      expect(html).toContain(">DEV · PREVIEW · 17ec923<");
    });

    it("development + SHA => DEV · <sha7> (recorta espacios)", () => {
      expect(resolverEtiquetaEntorno("development", "  17ec9233abcd  ")).toBe("DEV · 17ec923");
    });

    it("sin SHA (undefined, vacío o espacios) => DEV / DEV · PREVIEW exactos", () => {
      for (const sha of [undefined, "", "   "]) {
        expect(resolverEtiquetaEntorno("development", sha)).toBe("DEV");
        expect(resolverEtiquetaEntorno("preview", sha)).toBe("DEV · PREVIEW");
      }
      const html = renderToStaticMarkup(<DevEnvBadge appEnv="development" commitSha="" />);
      expect(html).toContain(">DEV<");
      expect(html).not.toContain("undefined");
    });

    it("production o sin entorno => null aunque haya SHA (fail-closed)", () => {
      expect(resolverEtiquetaEntorno("production", "17ec9233abcd")).toBeNull();
      expect(resolverEtiquetaEntorno(undefined, "17ec9233abcd")).toBeNull();
      expect(renderToStaticMarkup(<DevEnvBadge appEnv="production" commitSha="17ec9233abcd" />)).toBe("");
    });
  });
});
