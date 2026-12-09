import { describe, it, expect } from "vitest";
import {
  ESPECIFICACIONES,
  tarjetasEspecificacion,
  limpiarEspecificaciones,
  recomendados,
  rutaSeccion,
  estaDisponible,
  estacionDe,
  limpiarTemporadas,
  totalesPorPresentacion,
  movimientoStock,
  recomendadosCultivo,
  nivelIndicador,
  indicadoresFicha,
} from "./cultivo";

describe("especificaciones por tipo", () => {
  it("cada tipo tiene seis tarjetas", () => {
    for (const campos of Object.values(ESPECIFICACIONES)) expect(campos).toHaveLength(6);
  });
  it("muestra solo las cargadas, en el orden del tipo", () => {
    const t = tarjetasEspecificacion("plantines", { riego: "Moderado", especie: "Romero", suelo: " " });
    expect(t).toEqual([
      { label: "Especie", valor: "Romero" },
      { label: "Riego", valor: "Moderado" },
    ]);
  });
  it("un tipo desconocido no muestra tarjetas", () => {
    expect(tarjetasEspecificacion(null, { especie: "x" })).toEqual([]);
  });
  it("limpia claves ajenas al tipo y valores vacíos", () => {
    expect(limpiarEspecificaciones("insumos", { materiales: " Tierra ", especie: "x", aplicacion: "" })).toEqual({
      materiales: "Tierra",
    });
  });
});

describe("títulos editables en Insumos", () => {
  it("usa el título propio del producto y si no el por defecto", () => {
    const t = tarjetasEspecificacion("insumos", { materiales: "Turba", titulo_materiales: "Composición", aplicacion: "Macetas" });
    expect(t).toEqual([
      { label: "Composición", valor: "Turba" },
      { label: "Aplicación", valor: "Macetas" },
    ]);
  });
  it("guarda solo títulos distintos al por defecto", () => {
    expect(
      limpiarEspecificaciones("insumos", { materiales: "Turba", titulo_materiales: "Composición", titulo_aplicacion: "Aplicación" }),
    ).toEqual({ materiales: "Turba", titulo_materiales: "Composición" });
  });
  it("en Plantines los títulos son fijos", () => {
    expect(tarjetasEspecificacion("plantines", { especie: "Romero", titulo_especie: "X" })[0].label).toBe("Especie");
  });
});

describe("rutaSeccion", () => {
  it("cultivo va a /cultivo y el resto a /tienda", () => {
    expect(rutaSeccion("cultivo")).toBe("/cultivo");
    expect(rutaSeccion("tienda")).toBe("/tienda");
    expect(rutaSeccion(undefined)).toBe("/tienda");
  });
});

describe("recomendados", () => {
  const p = (slug: string, categoriaSlug: string, disponible = true) => ({ slug, categoriaSlug, disponible });
  const plantines = [p("romero", "plantines"), p("lavanda", "plantines"), p("menta", "plantines"), p("ruda", "plantines", false)];
  const insumos = [p("tierra", "insumos"), p("compost", "insumos"), p("balde", "insumos"), p("bancal", "insumos", false)];
  const todos = [...plantines, ...insumos];
  const slugs = (xs: { slug: string }[]) => xs.map((x) => x.slug);

  it("viendo un plantín: 2 insumos + 1 plantín", () => {
    expect(slugs(recomendados(p("romero", "plantines"), todos))).toEqual(["tierra", "compost", "lavanda"]);
  });
  it("viendo un insumo: 2 plantines + 1 insumo", () => {
    expect(slugs(recomendados(p("tierra", "insumos"), todos))).toEqual(["romero", "lavanda", "compost"]);
  });
  it("si falta la otra categoría, completa con la misma", () => {
    expect(slugs(recomendados(p("romero", "plantines"), plantines))).toEqual(["lavanda", "menta", "ruda"]);
    expect(slugs(recomendados(p("romero", "plantines"), [...plantines, p("tierra", "insumos")]))).toEqual(["tierra", "lavanda", "menta"]);
  });
  it("usa agotados solo si no hay suficientes disponibles", () => {
    const pocos = [p("romero", "plantines"), p("ruda", "plantines", false), p("tierra", "insumos")];
    expect(slugs(recomendados(p("romero", "plantines"), pocos))).toEqual(["tierra", "ruda"]);
  });
  it("nunca repite el actual ni duplica", () => {
    const r = slugs(recomendados(p("tierra", "insumos"), [...todos, ...todos]));
    expect(new Set(r).size).toBe(r.length);
    expect(r).not.toContain("tierra");
  });
});

describe("cosecha", () => {
  it("tiene las seis tarjetas de la consigna", () => {
    expect(ESPECIFICACIONES.cosecha.map((c) => c.label)).toEqual([
      "Especie",
      "Presentación",
      "Origen",
      "Consumo",
      "Conservación",
      "Uso",
    ]);
  });

  it("disponible = flag del panel y stock en alguna presentación", () => {
    const p = (disponible: boolean, stocks: (number | null)[]) => ({
      disponible,
      presentaciones: stocks.map((stock) => ({ stock })),
    });
    expect(estaDisponible(p(true, [0, 2]))).toBe(true);
    expect(estaDisponible(p(true, [0, 0]))).toBe(false);
    expect(estaDisponible(p(false, [5]))).toBe(false);
    expect(estaDisponible(p(true, [null]))).toBe(true); // sin control de stock
  });

  it("estación según la fecha de Uruguay (cortes fijos)", () => {
    const uy = (iso: string) => estacionDe(new Date(`${iso}T12:00:00-03:00`)).nombre;
    expect(uy("2026-09-21")).toBe("Invierno");
    expect(uy("2026-09-22")).toBe("Primavera");
    expect(uy("2026-12-20")).toBe("Primavera");
    expect(uy("2026-12-21")).toBe("Verano");
    expect(uy("2027-03-19")).toBe("Verano");
    expect(uy("2027-03-20")).toBe("Otoño");
    expect(uy("2027-06-20")).toBe("Otoño");
    expect(uy("2027-06-21")).toBe("Invierno");
    // El corte es a medianoche de Uruguay (UTC−3), no de UTC.
    expect(estacionDe(new Date("2026-12-21T02:30:00Z")).nombre).toBe("Primavera"); // 20/12 23:30 UY
    expect(estacionDe(new Date("2026-12-21T03:30:00Z")).nombre).toBe("Verano"); // 21/12 00:30 UY
    expect(estacionDe(new Date("2026-12-21T03:30:00Z")).emoji).toBe("🌞");
  });

  it("temporadas: solo las válidas, en orden fijo", () => {
    expect(limpiarTemporadas(["otono-invierno", "x", "primavera-verano"])).toEqual(["primavera-verano", "otono-invierno"]);
  });

  it("suma ítems repetidos por presentación", () => {
    const t = totalesPorPresentacion([
      { productoSlug: "tomate", presentacion: "250 g", cantidad: 2 },
      { productoSlug: "tomate", presentacion: "250 g", cantidad: 1 },
      { productoSlug: "tomate", presentacion: "500 g", cantidad: 1 },
    ]);
    expect([...t.values()].map((x) => x.cantidad)).toEqual([3, 1]);
  });

  it("stock al cambiar el estado del pedido", () => {
    expect(movimientoStock("pendiente", "cancelado")).toBe(1);
    expect(movimientoStock("cancelado", "confirmado")).toBe(-1);
    expect(movimientoStock("pendiente", "entregado")).toBe(0);
    expect(movimientoStock("cancelado", "cancelado")).toBe(0);
  });

  it("recomendaciones: Cosecha primero en Cosecha; excluida en Plantines/Insumos", () => {
    const prod = (slug: string, categoriaSlug: string, disponible = true) => ({ slug, categoriaSlug, disponible });
    const cos = new Set(["cosecha"]);
    const lista = [
      prod("p1", "plantines"),
      prod("c1", "cosecha"),
      prod("i1", "insumos"),
      prod("c2", "cosecha", false),
      prod("c3", "cosecha"),
    ];
    expect(recomendadosCultivo({ slug: "c1", categoriaSlug: "cosecha" }, true, lista, cos).map((p) => p.slug)).toEqual([
      "c3",
      "p1",
      "i1",
    ]);
    expect(
      recomendadosCultivo({ slug: "p1", categoriaSlug: "plantines" }, false, lista, cos).some((p) => p.categoriaSlug === "cosecha"),
    ).toBe(false);
  });
});

describe("plantines: riego y sol", () => {
  it("valida niveles del 1 al 5", () => {
    expect(nivelIndicador("3")).toBe(3);
    expect(nivelIndicador("0")).toBeNull();
    expect(nivelIndicador("6")).toBeNull();
    expect(nivelIndicador("2.5")).toBeNull();
    expect(nivelIndicador("")).toBeNull();
  });

  it("guarda los niveles solo en plantines", () => {
    expect(limpiarEspecificaciones("plantines", { especie: "Romero", nivelRiego: "3", nivelSol: "5" })).toEqual({
      especie: "Romero",
      nivelRiego: "3",
      nivelSol: "5",
    });
    expect(limpiarEspecificaciones("plantines", { nivelRiego: "", nivelSol: "9" })).toEqual({});
    expect(limpiarEspecificaciones("insumos", { nivelRiego: "3" })).toEqual({});
  });

  it("arma los indicadores de la ficha y no los muestra como tarjetas", () => {
    const v = { especie: "Romero", nivelRiego: "3", nivelSol: "5" };
    expect(indicadoresFicha("plantines", v).map((i) => [i.label, i.nivel])).toEqual([
      ["Riego", 3],
      ["Sol", 5],
    ]);
    expect(indicadoresFicha("plantines", { nivelSol: "2" }).map((i) => i.label)).toEqual(["Sol"]);
    expect(indicadoresFicha("cosecha", v)).toEqual([]);
    expect(tarjetasEspecificacion("plantines", v).map((t) => t.label)).toEqual(["Especie"]);
  });
});
