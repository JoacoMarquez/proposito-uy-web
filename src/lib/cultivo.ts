// Sección Cultivo: plantines e insumos.
//
// Las categorías de Cultivo viven en la misma tabla `categorias` que las de la
// Tienda, diferenciadas por `seccion = "cultivo"`, y cada una tiene un `tipo`
// que define qué tarjetas informativas muestra la ficha. Todos los productos
// son físicos: usan el mismo carrito, pedidos y entregas que la Tienda.
// Lógica pura (sin DB) para poder testearla y usarla en cliente y servidor.

export type Seccion = "tienda" | "cultivo";
export type TipoCultivo = "plantines" | "insumos" | "cosecha";

export const TIPOS_CULTIVO: TipoCultivo[] = ["plantines", "insumos", "cosecha"];

export interface CampoEspecificacion {
  key: string;
  label: string;
  ayuda?: string;
}

// Las seis tarjetas informativas de la ficha, por tipo (consigna de Pedro).
export const ESPECIFICACIONES: Record<TipoCultivo, CampoEspecificacion[]> = {
  plantines: [
    { key: "especie", label: "Especie" },
    { key: "presentacion", label: "Presentación" },
    { key: "exposicionSolar", label: "Exposición solar" },
    { key: "riego", label: "Riego" },
    { key: "suelo", label: "Suelo" },
    { key: "trasplante", label: "Trasplante" },
  ],
  insumos: [
    { key: "materiales", label: "Materiales" },
    { key: "caracteristicas", label: "Características" },
    { key: "presentacion", label: "Presentación" },
    { key: "aplicacion", label: "Aplicación" },
    { key: "recomendaciones", label: "Recomendaciones" },
    { key: "informacionAdicional", label: "Información adicional" },
  ],
  cosecha: [
    // Las claves `variedad` y `cosecha` se conservan para no perder lo ya
    // cargado en producción; solo cambian los títulos (consigna dic 2026).
    { key: "variedad", label: "Especie", ayuda: "Nombre científico. Ej.: Beta vulgaris var. cicla" },
    { key: "presentacion", label: "Presentación" },
    { key: "origen", label: "Origen" },
    { key: "cosecha", label: "Consumo", ayuda: "Plazo recomendado de consumo desde la entrega. Ej.: Dentro de los 5 días" },
    { key: "conservacion", label: "Conservación" },
    { key: "uso", label: "Uso" },
  ],
};

// ── Cosecha: stock, temporadas y estación ──

// Un producto se puede vender si está marcado disponible en el panel y tiene
// stock en alguna presentación. `stock` null = sin control (todo lo que no es
// Cosecha), así que para el resto del catálogo equivale al flag `disponible`.
export function hayStock(pres: { stock: number | null }[]): boolean {
  return pres.some((p) => p.stock == null || p.stock > 0);
}

export function estaDisponible(p: { disponible: boolean; presentaciones: { stock: number | null }[] }): boolean {
  return p.disponible && hayStock(p.presentaciones);
}

// Debajo de este número la ficha muestra "Quedan N".
export const STOCK_BAJO = 3;

export const TEMPORADAS = [
  { key: "primavera-verano", label: "Primavera–verano" },
  { key: "otono-invierno", label: "Otoño–invierno" },
] as const;
export type Temporada = (typeof TEMPORADAS)[number]["key"];

export function limpiarTemporadas(entrada: unknown[]): Temporada[] {
  const elegidas = entrada.map(String);
  return TEMPORADAS.map((t) => t.key).filter((k) => elegidas.includes(k));
}

// Cartel de estación (informativo). Cortes fijos de la consigna, con la fecha
// local de Uruguay (el server corre en UTC).
export interface Estacion {
  nombre: string;
  emoji: string;
}

export function estacionDe(fecha: Date = new Date()): Estacion {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Montevideo",
    month: "numeric",
    day: "numeric",
  }).formatToParts(fecha);
  const mes = Number(partes.find((x) => x.type === "month")?.value);
  const dia = Number(partes.find((x) => x.type === "day")?.value);
  const md = mes * 100 + dia;
  if (md >= 922 && md <= 1220) return { nombre: "Primavera", emoji: "🌸" };
  if (md >= 1221 || md <= 319) return { nombre: "Verano", emoji: "🌞" };
  if (md <= 620) return { nombre: "Otoño", emoji: "🍂" };
  return { nombre: "Invierno", emoji: "🌬️" };
}

// Cantidades pedidas por presentación (suma ítems repetidos del carrito).
export function totalesPorPresentacion(
  items: { productoSlug: string; presentacion: string; cantidad: number }[],
): Map<string, { productoSlug: string; presentacion: string; cantidad: number }> {
  const out = new Map<string, { productoSlug: string; presentacion: string; cantidad: number }>();
  for (const it of items) {
    const k = `${it.productoSlug}\u0000${it.presentacion}`;
    const ex = out.get(k);
    if (ex) ex.cantidad += it.cantidad;
    else out.set(k, { productoSlug: it.productoSlug, presentacion: it.presentacion, cantidad: it.cantidad });
  }
  return out;
}

// Al cambiar el estado de un pedido: +1 = reponer stock, -1 = volver a
// descontarlo, 0 = nada. El stock está "tomado" mientras el pedido no esté cancelado.
export function movimientoStock(antes: string, despues: string): -1 | 0 | 1 {
  if (antes === despues) return 0;
  if (despues === "cancelado") return 1;
  if (antes === "cancelado") return -1;
  return 0;
}

// ── Plantines: indicadores Riego y Sol (1 a 5) ──
// Se guardan en `especificaciones` (claves `nivelRiego` / `nivelSol`), así no
// hace falta migración. En la ficha se muestran cinco íconos, con los del
// nivel elegido pintados; si no se eligió nivel, el indicador no aparece.
export const NIVEL_MAX = 5;

export const INDICADORES_PLANTINES = [
  { key: "nivelRiego", label: "Riego", icono: "gota" },
  { key: "nivelSol", label: "Sol", icono: "sol" },
] as const;

export function nivelIndicador(v: unknown): number | null {
  const n = Number(String(v ?? "").trim());
  return Number.isInteger(n) && n >= 1 && n <= NIVEL_MAX ? n : null;
}

export function indicadoresFicha(
  tipo: string | null | undefined,
  valores: Record<string, string> | null | undefined,
): { key: string; label: string; icono: "gota" | "sol"; nivel: number }[] {
  if (tipo !== "plantines") return [];
  return INDICADORES_PLANTINES.flatMap((i) => {
    const nivel = nivelIndicador(valores?.[i.key]);
    return nivel ? [{ key: i.key, label: i.label, icono: i.icono, nivel }] : [];
  });
}

// Presentaciones con las que arranca un producto nuevo, por tipo.
export const PRESENTACIONES_INICIALES: Partial<Record<TipoCultivo, string[]>> = {
  plantines: ["2 L", "5 L"],
};

// En Insumos el título de cada tarjeta también se edita por producto (tierra,
// compost y recipientes tienen características distintas). Se guarda en
// `especificaciones` con la clave `titulo_<key>`; si queda vacío se usa el título por defecto.
export function titulosEditables(tipo: string | null | undefined): boolean {
  return tipo === "insumos";
}

export const claveTitulo = (key: string) => `titulo_${key}`;

export function esTipoCultivo(v: unknown): v is TipoCultivo {
  return typeof v === "string" && (TIPOS_CULTIVO as string[]).includes(v);
}

// Tarjetas a mostrar en la ficha: las del tipo, en orden, solo las cargadas.
export function tarjetasEspecificacion(
  tipo: string | null | undefined,
  valores: Record<string, string> | null | undefined,
): { label: string; valor: string }[] {
  if (!esTipoCultivo(tipo)) return [];
  const v = valores ?? {};
  const editables = titulosEditables(tipo);
  return ESPECIFICACIONES[tipo]
    .map((c) => ({
      label: (editables && String(v[claveTitulo(c.key)] ?? "").trim()) || c.label,
      valor: String(v[c.key] ?? "").trim(),
    }))
    .filter((t) => t.valor !== "");
}

// Normaliza lo que llega del formulario del panel: solo claves del tipo, sin vacíos.
export function limpiarEspecificaciones(
  tipo: string | null | undefined,
  entrada: Record<string, unknown>,
): Record<string, string> {
  if (!esTipoCultivo(tipo)) return {};
  const editables = titulosEditables(tipo);
  const out: Record<string, string> = {};
  for (const c of ESPECIFICACIONES[tipo]) {
    const val = String(entrada[c.key] ?? "").trim();
    if (val) out[c.key] = val;
    if (editables) {
      const titulo = String(entrada[claveTitulo(c.key)] ?? "").trim();
      if (titulo && titulo !== c.label) out[claveTitulo(c.key)] = titulo;
    }
  }
  if (tipo === "plantines") {
    for (const i of INDICADORES_PLANTINES) {
      const nivel = nivelIndicador(entrada[i.key]);
      if (nivel) out[i.key] = String(nivel);
    }
  }
  return out;
}

// Rutas públicas según la sección de la categoría.
export function rutaSeccion(seccion: string | null | undefined): string {
  return seccion === "cultivo" ? "/cultivo" : "/tienda";
}

export function nombreSeccion(seccion: string | null | undefined): string {
  return seccion === "cultivo" ? "Cultivo" : "Tienda";
}

// "También puede interesarte" (consigna de Pedro, 25/11): 3 productos de
// Cultivo que crucen categorías. Viendo un Insumo → 2 Plantines + 1 Insumo;
// viendo un Plantín → 2 Insumos + 1 Plantín. Sin repetir el actual ni
// duplicados, priorizando los disponibles. Si no alcanza para esa
// distribución, se completa con otros disponibles de Cultivo y, en último
// caso, con agotados. Respeta el orden recibido (el del panel).
export function recomendados<T extends { slug: string; categoriaSlug: string; disponible: boolean }>(
  actual: { slug: string; categoriaSlug: string },
  candidatos: T[],
  cantidad = 3,
): T[] {
  const otros = candidatos.filter((p) => p.slug !== actual.slug);
  const disponibles = otros.filter((p) => p.disponible);
  const deOtraCat = disponibles.filter((p) => p.categoriaSlug !== actual.categoriaSlug);
  const mismaCat = disponibles.filter((p) => p.categoriaSlug === actual.categoriaSlug);

  const out: T[] = [];
  const sumar = (lista: T[], hasta: number) => {
    for (const p of lista) {
      if (out.length >= hasta) break;
      if (!out.some((x) => x.slug === p.slug)) out.push(p);
    }
  };
  const deOtra = Math.min(cantidad - 1, 2); // 2 de la otra categoría (con 3 lugares)
  sumar(deOtraCat, deOtra);
  sumar(mismaCat, out.length + (cantidad - deOtra)); // 1 de la misma
  sumar(disponibles, cantidad); // faltantes: cualquier otro disponible
  sumar(otros, cantidad); // último recurso: agotados
  return out;
}

// "También puede interesarte" según el tipo del producto actual (consigna de
// Cosecha): en una ficha de Cosecha se muestran otras Cosechas disponibles,
// completando con Plantines/Insumos disponibles; en Plantines/Insumos se
// excluye Cosecha y aplica el cruce de `recomendados`.
export function recomendadosCultivo<T extends { slug: string; categoriaSlug: string; disponible: boolean }>(
  actual: { slug: string; categoriaSlug: string },
  esCosecha: boolean,
  candidatos: T[],
  slugsCosecha: Set<string>,
  cantidad = 3,
): T[] {
  if (!esCosecha) return recomendados(actual, candidatos.filter((p) => !slugsCosecha.has(p.categoriaSlug)), cantidad);
  const otros = candidatos.filter((p) => p.slug !== actual.slug && p.disponible);
  return [
    ...otros.filter((p) => slugsCosecha.has(p.categoriaSlug)),
    ...otros.filter((p) => !slugsCosecha.has(p.categoriaSlug)),
  ].slice(0, cantidad);
}
