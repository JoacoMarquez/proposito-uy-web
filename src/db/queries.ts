// Capa de acceso a datos. Las páginas y el panel leen el contenido desde acá.

import { db } from "./index";
import { productos, presentaciones, categorias, recetas, preguntas, pedidos, pedidoItems, suscriptores, imagenes, paginas } from "./schema";
import { esquemaDePagina } from "./paginas-esquema";
import { and, asc, desc, eq, gte, inArray, isNotNull, max, sql } from "drizzle-orm";
import type { Producto, Presentacion, Categoria, Receta, Pregunta } from "./schema";
import { totalesPorPresentacion, movimientoStock, estaDisponible, type Seccion } from "../lib/cultivo";

export type { Categoria, Receta, Pregunta } from "./schema";
export type ProductoFull = Producto & { presentaciones: Presentacion[] };

// ── Productos ──
export async function getProductos(): Promise<ProductoFull[]> {
  const [prods, pres] = await Promise.all([
    // `id` desempata productos con el mismo `orden`, para que el listado sea estable.
    db.select().from(productos).orderBy(asc(productos.orden), asc(productos.id)),
    db.select().from(presentaciones).orderBy(asc(presentaciones.orden)),
  ]);
  return prods.map((p) => ({
    ...p,
    presentaciones: pres.filter((x) => x.productoId === p.id),
  }));
}

export async function getProducto(slug: string): Promise<ProductoFull | undefined> {
  const [p] = await db.select().from(productos).where(eq(productos.slug, slug)).limit(1);
  if (!p) return undefined;
  const pres = await db
    .select()
    .from(presentaciones)
    .where(eq(presentaciones.productoId, p.id))
    .orderBy(asc(presentaciones.orden));
  return { ...p, presentaciones: pres };
}

// Productos aliados de `p`, en ambos sentidos: el que tiene cargado + los que
// lo tienen a él como aliado (así la relación se ve desde los dos productos).
export async function getAliados(p: ProductoFull): Promise<ProductoFull[]> {
  const inversos = await db
    .select({ slug: productos.slug })
    .from(productos)
    .where(eq(productos.productoAliadoSlug, p.slug))
    .orderBy(asc(productos.orden), asc(productos.id));
  const slugs = new Set<string>();
  if (p.productoAliadoSlug) slugs.add(p.productoAliadoSlug);
  for (const x of inversos) slugs.add(x.slug);
  slugs.delete(p.slug);
  const lista = await Promise.all([...slugs].map((s) => getProducto(s)));
  return lista.filter((x): x is ProductoFull => Boolean(x));
}

export async function getProductosPorCategoria(cat: string): Promise<ProductoFull[]> {
  // En la tienda pública se ordenan por `ordenCategoria` (reordenable desde el
  // panel), independiente del orden global usado en "Los más pedidos".
  return (await getProductos())
    .filter((p) => p.categoriaSlug === cat)
    .sort((a, b) => a.ordenCategoria - b.ordenCategoria);
}

// Guarda el orden de los productos dentro de una categoría (arrastre en el
// panel). `idsEnOrden` = ids en el orden deseado; se les asigna 0..n en
// `ordenCategoria`, sin tocar el orden global ni otras categorías.
export async function actualizarOrdenCategoria(idsEnOrden: number[]): Promise<void> {
  await Promise.all(
    idsEnOrden.map((id, i) =>
      db.update(productos).set({ ordenCategoria: i }).where(eq(productos.id, id)),
    ),
  );
}

// Productos de una sección del sitio (Tienda o Cultivo), según su categoría.
export async function getProductosSeccion(seccion: Seccion): Promise<ProductoFull[]> {
  const [prods, cats] = await Promise.all([getProductos(), getCategorias(seccion)]);
  const slugs = new Set(cats.map((c) => c.slug));
  return prods.filter((p) => slugs.has(p.categoriaSlug));
}

// Slugs de las categorías de Cosecha (tipo "cosecha"; hoy una sola).
export async function getSlugsCosecha(): Promise<Set<string>> {
  const filas = await db.select({ slug: categorias.slug }).from(categorias).where(eq(categorias.tipo, "cosecha"));
  return new Set(filas.map((f) => f.slug));
}

// Aviso del inicio / distintivo en Cultivo: ¿hay algo de Cosecha para vender?
// Devuelve el slug de la categoría con cosecha disponible, o null.
// Trae solo los productos de Cosecha (no todo el catálogo): corre en Inicio y
// en Cultivo, y cada fila de más es CPU del Worker.
export async function cosechaDisponible(): Promise<string | null> {
  const prods = await db
    .select({ producto: productos })
    .from(productos)
    .innerJoin(categorias, eq(categorias.slug, productos.categoriaSlug))
    .where(eq(categorias.tipo, "cosecha"))
    .orderBy(asc(productos.orden), asc(productos.id));
  if (prods.length === 0) return null;
  const pres = await db
    .select()
    .from(presentaciones)
    .where(inArray(presentaciones.productoId, prods.map((x) => x.producto.id)));
  const conPres = prods.map(({ producto: p }) => ({ ...p, presentaciones: pres.filter((x) => x.productoId === p.id) }));
  return conPres.find((p) => estaDisponible(p))?.categoriaSlug ?? null;
}

// "Los más pedidos": solo productos de la Tienda (Cultivo usa "También puede interesarte").
export async function getDestacados(): Promise<ProductoFull[]> {
  return (await getProductosSeccion("tienda")).filter((p) => p.destacado);
}

// Reordena SOLO los destacados ("Los más pedidos" del inicio) entre sí.
// Permuta entre ellos los valores de `orden` que ya ocupan, sin tocar el resto
// del catálogo: cada producto no destacado conserva su orden, y los destacados
// quedan en la secuencia recibida (idsEnOrden = ids en el orden deseado).
export async function actualizarOrdenDestacados(idsEnOrden: number[]): Promise<void> {
  const dest = await db
    .select({ id: productos.id, orden: productos.orden })
    .from(productos)
    .where(eq(productos.destacado, true));
  const slots = slotsDistintos(dest.map((d) => d.orden));
  await Promise.all(
    idsEnOrden.map((id, i) =>
      slots[i] === undefined
        ? Promise.resolve()
        : db.update(productos).set({ orden: slots[i] }).where(eq(productos.id, id)),
    ),
  );
}

// Ordena los valores de `orden` y los vuelve estrictamente crecientes. Si dos
// destacados compartían valor (ej. productos creados con orden 0), permutarlos
// dejaba un empate y la base los devolvía en cualquier orden.
export function slotsDistintos(ordenes: number[]): number[] {
  const slots = [...ordenes].sort((a, b) => a - b);
  for (let i = 1; i < slots.length; i++) {
    if (slots[i] <= slots[i - 1]) slots[i] = slots[i - 1] + 1;
  }
  return slots;
}

// ── Categorías ──
// Por defecto devuelve las de la Tienda: así todas las páginas existentes
// (inicio, tienda, panel de productos) siguen sin ver las de Cultivo.
export async function getCategorias(seccion: Seccion = "tienda"): Promise<Categoria[]> {
  return db
    .select()
    .from(categorias)
    .where(eq(categorias.seccion, seccion))
    .orderBy(asc(categorias.orden));
}

export async function getCategoria(slug: string): Promise<Categoria | undefined> {
  const [c] = await db.select().from(categorias).where(eq(categorias.slug, slug)).limit(1);
  return c;
}

// Edición de contenido de una categoría (no se crean/eliminan: son fijas).
export interface CategoriaContenidoInput {
  nombre: string;
  descripcion: string;
  descripcionGeneral: string;
  caracteristicas: string[];
  notasCreador: string[];
  imagen: string | null;
  imagenMovil: string | null;
}

export async function actualizarCategoria(slug: string, data: CategoriaContenidoInput): Promise<void> {
  await db.update(categorias).set(data).where(eq(categorias.slug, slug));
}

// ── Recetas ──
export async function getRecetas(): Promise<Receta[]> {
  return db.select().from(recetas).orderBy(asc(recetas.orden));
}

export async function getReceta(slug: string): Promise<Receta | undefined> {
  const [r] = await db.select().from(recetas).where(eq(recetas.slug, slug)).limit(1);
  return r;
}

// ── Preguntas ──
export async function getPreguntas(): Promise<Pregunta[]> {
  return db.select().from(preguntas).orderBy(asc(preguntas.orden));
}

export const TEMAS_PREGUNTA = ["pedidos", "elaboracion", "nutricional"] as const;

export interface PreguntaInput {
  tema: string;
  pregunta: string;
  microResumen: string;
  desarrollo: string[];
  orden: number;
}

export async function getPreguntaById(id: number): Promise<Pregunta | undefined> {
  const [p] = await db.select().from(preguntas).where(eq(preguntas.id, id)).limit(1);
  return p;
}

export async function upsertPregunta(id: number | null, data: PreguntaInput): Promise<number> {
  if (id) {
    await db.update(preguntas).set(data).where(eq(preguntas.id, id));
    return id;
  }
  const [p] = await db.insert(preguntas).values(data).returning({ id: preguntas.id });
  return p.id;
}

export async function deletePregunta(id: number): Promise<void> {
  await db.delete(preguntas).where(eq(preguntas.id, id));
}

// ── Mutaciones (panel admin) ──
export interface ProductoInput {
  slug: string;
  nombre: string;
  variante: string;
  categoriaSlug: string;
  descripcion: string;
  textoInformativo: string | null;
  proteina: string | null;
  asesoramiento: boolean;
  asesoramientoTexto: string | null;
  ingredientes: string;
  packaging: string;
  conservacion: string;
  uso: string | null;
  vencimiento: string;
  tamanoUnitario: string | null;
  contenido: string | null;
  nota: string | null;
  productoAliadoSlug: string | null;
  destacado: boolean;
  disponible: boolean;
  imagen: string | null;
  imagen2: string | null;
  // Cultivo: valores de las tarjetas informativas (ver src/lib/cultivo.ts).
  especificaciones?: Record<string, string>;
  // Cosecha: temporadas de la ficha.
  temporadas?: string[];
}

export async function getProductoById(id: number): Promise<ProductoFull | undefined> {
  const [p] = await db.select().from(productos).where(eq(productos.id, id)).limit(1);
  if (!p) return undefined;
  const pres = await db
    .select()
    .from(presentaciones)
    .where(eq(presentaciones.productoId, id))
    .orderBy(asc(presentaciones.orden));
  return { ...p, presentaciones: pres };
}

export async function upsertProducto(
  id: number | null,
  data: ProductoInput,
  pres: { label: string; precio: number; frascosGratis: number | null; stock?: number | null }[],
): Promise<number> {
  let prodId = id;
  if (id) {
    await db.update(productos).set(data).where(eq(productos.id, id));
  } else {
    // Los productos nuevos van al final (orden global y de su categoría) en vez
    // de quedar en 0 empatados con el primero.
    const [m] = await db
      .select({ orden: max(productos.orden), ordenCategoria: max(productos.ordenCategoria) })
      .from(productos);
    const [r] = await db
      .insert(productos)
      .values({ ...data, orden: (m?.orden ?? -1) + 1, ordenCategoria: (m?.ordenCategoria ?? -1) + 1 })
      .returning({ id: productos.id });
    prodId = r.id;
  }
  await db.delete(presentaciones).where(eq(presentaciones.productoId, prodId!));
  if (pres.length) {
    await db.insert(presentaciones).values(
      pres.map((p, i) => ({
        productoId: prodId!,
        label: p.label,
        precio: p.precio,
        frascosGratis: p.frascosGratis,
        stock: p.stock ?? null,
        orden: i,
      })),
    );
  }
  return prodId!;
}

export async function deleteProducto(id: number): Promise<void> {
  await db.delete(productos).where(eq(productos.id, id));
}

export interface RecetaInput {
  slug: string;
  titulo: string;
  descripcion: string;
  productosAliados: string[];
  almacenamientoEnvase: string | null;
  almacenamientoVidaUtil: string | null;
  rendimiento: Record<string, any> | null;
  ingredientes: string[];
  procedimiento: string[];
  materiales: string[];
  notas: string[];
  imagen: string | null;
  imagen2: string | null;
  orden: number;
}

export async function getRecetaById(id: number): Promise<Receta | undefined> {
  const [r] = await db.select().from(recetas).where(eq(recetas.id, id)).limit(1);
  return r;
}

// Guarda el nuevo orden de varias recetas (reordenamiento por arrastre).
export async function actualizarOrdenRecetas(ordenes: { id: number; orden: number }[]): Promise<void> {
  await Promise.all(
    ordenes.map((o) => db.update(recetas).set({ orden: o.orden }).where(eq(recetas.id, o.id))),
  );
}

export async function upsertReceta(id: number | null, data: RecetaInput): Promise<number> {
  if (id) {
    await db.update(recetas).set(data).where(eq(recetas.id, id));
    return id;
  }
  const [r] = await db.insert(recetas).values(data).returning({ id: recetas.id });
  return r.id;
}

export async function deleteReceta(id: number): Promise<void> {
  await db.delete(recetas).where(eq(recetas.id, id));
}

// ── Pedidos ──
export interface NuevoPedido {
  nombre: string;
  celular: string;
  email: string;
  direccion: string | null;
  notas: string | null;
  modalidad: string;
  agenda: string;
  fechaAgenda: string | null;
  metodoPago: string;
  subtotal: number;
  costoEnvio: number;
  total: number;
  clienteId?: number | null;
}
export interface ItemPedido {
  productoSlug: string;
  nombre: string;
  presentacion: string;
  precioUnitario: number;
  cantidad: number;
}

// Próximo número de pedido correlativo "P-N". N arranca en el "número inicial"
// configurable (Contenido → Tienda) y sigue desde el mayor correlativo ya usado.
export async function proximoNumeroPedido(): Promise<string> {
  const tienda = await getContenido("tienda");
  const inicial = Math.max(1, parseInt(String(tienda.pedidoNumeroInicial ?? "1"), 10) || 1);
  const filas = await db.select({ numero: pedidos.numero }).from(pedidos);
  let maxN = inicial - 1;
  for (const f of filas) {
    const m = /^P-(\d+)$/.exec(f.numero);
    if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
  }
  return "P-" + (maxN + 1);
}

export async function crearPedido(data: NuevoPedido, items: ItemPedido[]): Promise<string> {
  // Reintenta si dos pedidos casi simultáneos calculan el mismo número (unique).
  for (let intento = 0; intento < 5; intento++) {
    const numero = await proximoNumeroPedido();
    try {
      const [row] = await db.insert(pedidos).values({ numero, ...data }).returning({ id: pedidos.id });
      await db.insert(pedidoItems).values(items.map((i) => ({ pedidoId: row.id, ...i })));
      return numero;
    } catch (e: any) {
      const colision = e?.code === "23505" || /unique|duplicad|duplicate/i.test(String(e?.message ?? ""));
      if (!colision || intento === 4) throw e;
    }
  }
  throw new Error("No se pudo generar el número de pedido.");
}

export async function getPedidoByNumero(numero: string) {
  const [p] = await db.select().from(pedidos).where(eq(pedidos.numero, numero)).limit(1);
  if (!p) return undefined;
  const items = await db.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, p.id));
  return { ...p, items };
}

export async function getPedidos() {
  return db.select().from(pedidos).orderBy(desc(pedidos.id));
}

export async function getPedidoById(id: number) {
  const [p] = await db.select().from(pedidos).where(eq(pedidos.id, id)).limit(1);
  if (!p) return undefined;
  const items = await db.select().from(pedidoItems).where(eq(pedidoItems.pedidoId, p.id));
  return { ...p, items };
}

export const ESTADOS_PEDIDO = ["pendiente", "confirmado", "entregado", "cancelado"] as const;
export const ESTADOS_PAGO = ["pendiente", "pagado"] as const;

export async function actualizarEstadoPedido(id: number, estado: string) {
  const pedido = await getPedidoById(id);
  if (!pedido) return;
  await db.update(pedidos).set({ estado }).where(eq(pedidos.id, id));
  // Cosecha: cancelar repone el stock; des-cancelar lo vuelve a descontar.
  const mov = movimientoStock(pedido.estado, estado);
  if (mov !== 0) await moverStock(pedido.items, mov);
}

export async function actualizarEstadoPago(id: number, estadoPago: string) {
  await db.update(pedidos).set({ estadoPago }).where(eq(pedidos.id, id));
}

// Elimina un pedido (para borrar pruebas, duplicados o cargas por error).
// Los pedido_items se borran en cascada (FK onDelete: "cascade"). (PROP-110)
export async function eliminarPedido(id: number): Promise<void> {
  // Si el pedido todavía tenía el stock tomado (pendiente/confirmado), se
  // repone. Uno entregado ya salió; uno cancelado ya lo devolvió.
  const pedido = await getPedidoById(id);
  if (pedido && (pedido.estado === "pendiente" || pedido.estado === "confirmado")) {
    await moverStock(pedido.items, 1);
  }
  await db.delete(pedidos).where(eq(pedidos.id, id));
}

// ── Stock (Cosecha) ──
// Solo afecta presentaciones con control de stock (stock no null); el resto
// del catálogo pasa de largo. Los ítems se identifican por slug + label.

type ItemStock = { productoSlug: string; presentacion: string; cantidad: number };

async function idsPresentaciones(items: ItemStock[]) {
  const slugs = [...new Set(items.map((i) => i.productoSlug))];
  if (slugs.length === 0) return [];
  return db
    .select({ id: presentaciones.id, slug: productos.slug, label: presentaciones.label, stock: presentaciones.stock })
    .from(presentaciones)
    .innerJoin(productos, eq(presentaciones.productoId, productos.id))
    .where(and(inArray(productos.slug, slugs), isNotNull(presentaciones.stock)));
}

// Descuenta el stock de un pedido. Si alguna presentación no alcanza, no
// descuenta nada y devuelve cuál falló (con lo que queda) para avisar al cliente.
export async function reservarStock(
  items: ItemStock[],
): Promise<{ ok: true } | { ok: false; productoSlug: string; presentacion: string; quedan: number }> {
  const filas = await idsPresentaciones(items);
  const hechos: { id: number; cantidad: number }[] = [];
  for (const t of totalesPorPresentacion(items).values()) {
    const f = filas.find((x) => x.slug === t.productoSlug && x.label === t.presentacion);
    if (!f) continue; // sin control de stock
    // Descuento condicional: atómico frente a otro pedido simultáneo.
    const [r] = await db
      .update(presentaciones)
      .set({ stock: sql`${presentaciones.stock} - ${t.cantidad}` })
      .where(and(eq(presentaciones.id, f.id), gte(presentaciones.stock, t.cantidad)))
      .returning({ id: presentaciones.id });
    if (!r) {
      await devolver(hechos);
      const [actual] = await db.select({ stock: presentaciones.stock }).from(presentaciones).where(eq(presentaciones.id, f.id));
      return { ok: false, productoSlug: t.productoSlug, presentacion: t.presentacion, quedan: Math.max(0, actual?.stock ?? 0) };
    }
    hechos.push({ id: f.id, cantidad: t.cantidad });
  }
  return { ok: true };
}

async function devolver(hechos: { id: number; cantidad: number }[]) {
  await Promise.all(
    hechos.map((h) =>
      db.update(presentaciones).set({ stock: sql`${presentaciones.stock} + ${h.cantidad}` }).where(eq(presentaciones.id, h.id)),
    ),
  );
}

// Repone (signo 1) o vuelve a descontar (signo -1, sin bajar de 0) el stock
// de los ítems de un pedido. Lo usan el cambio de estado y la eliminación.
export async function moverStock(items: ItemStock[], signo: 1 | -1): Promise<void> {
  const filas = await idsPresentaciones(items);
  await Promise.all(
    [...totalesPorPresentacion(items).values()].map((t) => {
      const f = filas.find((x) => x.slug === t.productoSlug && x.label === t.presentacion);
      if (!f) return Promise.resolve();
      return db
        .update(presentaciones)
        .set({ stock: sql`GREATEST(${presentaciones.stock} + ${signo * t.cantidad}, 0)` })
        .where(eq(presentaciones.id, f.id));
    }),
  );
}

// ── Contenido editable de páginas (CMS liviano) ──
// Mezcla los defaults del esquema (los literales actuales) con lo guardado en la
// tabla `paginas`. Toda clave no guardada cae a su default → nada se rompe aunque
// la tabla esté vacía. Las páginas .astro llaman getContenido("inicio"), etc.
export async function getContenido(slug: string): Promise<Record<string, any>> {
  const defaults = esquemaDePagina(slug)?.defaults ?? {};
  const [row] = await db.select().from(paginas).where(eq(paginas.slug, slug)).limit(1);
  const guardado = (row?.bloques as Record<string, unknown> | undefined) ?? {};
  return { ...defaults, ...guardado };
}

// Guarda (o actualiza) el contenido de una página. Upsert por slug
// (onConflictDoUpdate). Llamado desde /admin/contenido/[slug].
export async function upsertPagina(slug: string, bloques: Record<string, unknown>): Promise<void> {
  await db
    .insert(paginas)
    .values({ slug, bloques })
    .onConflictDoUpdate({ target: paginas.slug, set: { bloques, actualizadoEn: new Date() } });
}

// ── Newsletter ──
// Inserta el suscriptor. Devuelve "duplicado" si el email ya estaba registrado.
export async function suscribirNewsletter(email: string): Promise<"ok" | "duplicado"> {
  const [row] = await db
    .insert(suscriptores)
    .values({ email: email.trim().toLowerCase() })
    .onConflictDoNothing({ target: suscriptores.email })
    .returning({ id: suscriptores.id });
  return row ? "ok" : "duplicado";
}

export async function estaSuscripto(email: string): Promise<boolean> {
  const [row] = await db
    .select({ id: suscriptores.id })
    .from(suscriptores)
    .where(eq(suscriptores.email, email.trim().toLowerCase()))
    .limit(1);
  return Boolean(row);
}

export async function desuscribirNewsletter(email: string): Promise<void> {
  await db.delete(suscriptores).where(eq(suscriptores.email, email.trim().toLowerCase()));
}

// ── Imágenes (subidas desde el panel, guardadas en la base) ──
// Tipos permitidos y tamaño máximo del archivo subido (validación compartida
// entre el form del panel y, si hiciera falta, otros llamadores).
export const IMAGEN_MIMES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"] as const;
export const IMAGEN_MAX_BYTES = 2 * 1024 * 1024; // 2 MB

export async function guardarImagen(dataBase64: string, mime: string): Promise<number> {
  const [row] = await db.insert(imagenes).values({ data: dataBase64, mime }).returning({ id: imagenes.id });
  return row.id;
}

export async function getImagen(id: number): Promise<{ data: string; mime: string } | undefined> {
  const [row] = await db
    .select({ data: imagenes.data, mime: imagenes.mime })
    .from(imagenes)
    .where(eq(imagenes.id, id))
    .limit(1);
  return row;
}

// ── Helpers (puros) ──
export function nombreCompleto(p: { nombre: string; variante: string }): string {
  return `${p.nombre} | ${p.variante}`;
}

export function precioDesde(p: ProductoFull): number {
  return Math.min(...p.presentaciones.map((pr) => pr.precio));
}

export function formatoPrecio(precio: number): string {
  return `$U${precio.toLocaleString("es-UY")}`;
}

// ── Retornables ──
// Precio equivalente por unidad aprovechando la devolución: devolviendo
// `frascos` envases recibís 1 unidad gratis, así que por cada `frascos + 1`
// unidades pagás solo `frascos`. Efectivo = precio · frascos / (frascos + 1).
export function precioRetornable(precio: number, frascos: number): number {
  if (frascos <= 0) return precio;
  return Math.round((precio * frascos) / (frascos + 1));
}

// ¿El producto tiene al menos una presentación retornable?
export function esRetornable(p: ProductoFull): boolean {
  return p.presentaciones.some((pr) => pr.frascosGratis != null && pr.frascosGratis > 0);
}

export interface FilaRetornable {
  producto: string; // "Crema | Cajú - 330 g"
  frascos: number;
}

// Arma la grilla de retornabilidad automáticamente desde los productos: una
// fila por cada presentación que tenga `frascosGratis` cargado. Reemplaza la
// tabla que antes se mantenía a mano en el panel. Se ordena de menor a mayor
// cantidad de frascos (y por nombre a igual cantidad, para que sea estable).
export async function getGrillaRetornables(): Promise<FilaRetornable[]> {
  const prods = await getProductos();
  const filas: FilaRetornable[] = [];
  for (const p of prods) {
    for (const pr of p.presentaciones) {
      if (pr.frascosGratis != null && pr.frascosGratis > 0) {
        filas.push({ producto: `${nombreCompleto(p)} - ${pr.label}`, frascos: pr.frascosGratis });
      }
    }
  }
  return filas.sort(
    (a, b) => a.frascos - b.frascos || a.producto.localeCompare(b.producto, "es"),
  );
}
