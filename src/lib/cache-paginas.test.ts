import { describe, expect, it } from "vitest";
import { esCacheable, paraGuardar } from "./cache-paginas";

describe("esCacheable", () => {
  it("cachea páginas públicas para visitantes sin sesión", () => {
    for (const p of ["/", "/tienda", "/tienda/catalogo", "/cultivo/cosecha", "/producto/S-GA-CK", "/recetario/REC-ALF", "/legales/cookies", "/nosotros"]) {
      expect(esCacheable("GET", p, false)).toBe(true);
    }
  });

  it("nunca cachea con sesión, fuera de GET ni páginas personales o del panel", () => {
    expect(esCacheable("GET", "/", true)).toBe(false);
    expect(esCacheable("POST", "/contacto", false)).toBe(false);
    for (const p of ["/admin", "/admin/productos", "/carrito", "/checkout", "/favoritos", "/cuenta", "/pedido/123", "/api/pedidos", "/tiendas", "/cultivos"]) {
      expect(esCacheable("GET", p, false)).toBe(false);
    }
  });
});

describe("paraGuardar", () => {
  const html = { "Content-Type": "text/html; charset=utf-8" };
  it("guarda solo HTML 200 sin cookies, con vencimiento", () => {
    const copia = paraGuardar(new Response("ok", { status: 200, headers: html }));
    expect(copia?.headers.get("Cache-Control")).toBe("public, max-age=60");
    expect(paraGuardar(new Response("x", { status: 404, headers: html }))).toBeNull();
    expect(paraGuardar(new Response("x", { status: 200, headers: { ...html, "Set-Cookie": "a=b" } }))).toBeNull();
    expect(paraGuardar(new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }))).toBeNull();
  });
});
