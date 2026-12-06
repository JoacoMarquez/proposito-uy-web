import type { APIRoute } from "astro";
import { getProducto, getContenido, crearPedido, reservarStock, moverStock, type ItemPedido } from "../../db/queries";
import { estaDisponible } from "../../lib/cultivo";
import { enviarMailsPedido } from "../../lib/mail";
import { validarAgenda, parseLicencia } from "../../lib/agenda";
import { esSlugMix, RECARGO_CAJU, mixValido, precioMix, etiquetaMix, type MixDetalle } from "../../lib/barrasMix";
import { costoEnvio as calcularEnvio } from "../../lib/envio";

export const prerender = false;

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const POST: APIRoute = async ({ request, locals }) => {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Datos inválidos." }, 400);
  }

  const { nombre, celular, email, direccion, notas, modalidad, agenda, fechaAgenda, metodoPago, items } = body ?? {};

  if (!nombre || !celular || !email || !modalidad || !agenda || !metodoPago) {
    return json({ error: "Faltan datos del pedido." }, 400);
  }
  if (!["entrega", "retiro"].includes(modalidad)) return json({ error: "Modalidad inválida." }, 400);

  // Contenido editable (Contenido › Tienda): recargo Mix + período de licencia.
  const tiendaCfg = await getContenido("tienda");
  const recargoCaju = Math.max(0, parseInt(String(tiendaCfg?.recargoCajuMix ?? ""), 10) || RECARGO_CAJU);

  // Rechaza fechas dentro de la licencia (además de ocultarlas en el checkout). (PROP-111)
  const agendaOk = validarAgenda(agenda, fechaAgenda, parseLicencia(tiendaCfg));
  if (!agendaOk) return json({ error: "Elegí un día de agenda válido." }, 400);
  if (modalidad === "entrega" && !direccion) return json({ error: "Falta la dirección de entrega." }, 400);
  if (!Array.isArray(items) || items.length === 0) return json({ error: "El carrito está vacío." }, 400);

  // Revalidar cada ítem contra la base (no confiamos en los precios del cliente).
  const validados: ItemPedido[] = [];
  let subtotal = 0;
  for (const it of items) {
    const prod = await getProducto(String(it?.slug ?? ""));
    if (!prod || !estaDisponible(prod)) continue;
    const cantidad = Math.max(1, Math.floor(Number(it?.cantidad) || 0));

    // Caja personalizada de Barras Mix: el precio se recalcula desde la regla,
    // tomando la base del tamaño desde la DB + recargo por barras de Cajú.
    if (esSlugMix(prod.slug) && it?.mix) {
      const mix = it.mix as MixDetalle;
      if (!mixValido(mix)) continue;
      const base = prod.presentaciones.find((p) => p.label === mix.tamano);
      if (!base) continue;
      const precioUnitario = precioMix(base.precio, mix, recargoCaju);
      subtotal += precioUnitario * cantidad;
      validados.push({
        productoSlug: prod.slug,
        nombre: `${prod.nombre} | ${prod.variante}`,
        presentacion: etiquetaMix(mix),
        precioUnitario,
        cantidad,
      });
      continue;
    }

    const pres = prod.presentaciones.find((p) => p.label === it?.presentacion);
    if (!pres) continue;
    subtotal += pres.precio * cantidad;
    validados.push({
      productoSlug: prod.slug,
      nombre: `${prod.nombre} | ${prod.variante}`,
      presentacion: pres.label,
      precioUnitario: pres.precio,
      cantidad,
    });
  }

  if (validados.length === 0) return json({ error: "No hay productos válidos en el carrito." }, 400);

  const costoEnvio = calcularEnvio(subtotal, modalidad);
  const total = subtotal + costoEnvio;

  // Cosecha: descuenta el stock antes de crear el pedido. Si algo no alcanza
  // (otro cliente compró antes o el carrito quedó viejo), se rechaza entero.
  const reserva = await reservarStock(validados);
  if (!reserva.ok) {
    const item = validados.find((v) => v.productoSlug === reserva.productoSlug && v.presentacion === reserva.presentacion);
    const nombreItem = `${item?.nombre ?? reserva.productoSlug} (${reserva.presentacion})`;
    const detalle =
      reserva.quedan === 0
        ? `${nombreItem} se agotó.`
        : `De ${nombreItem} ${reserva.quedan === 1 ? "queda 1 unidad" : `quedan ${reserva.quedan} unidades`}.`;
    return json({ error: `${detalle} Ajustá la cantidad en el carrito para continuar.` }, 409);
  }

  let numero: string;
  try {
    numero = await crearPedido(
      {
        nombre: String(nombre),
        celular: String(celular),
        email: String(email),
        direccion: modalidad === "entrega" ? String(direccion) : null,
        notas: notas ? String(notas) : null,
        modalidad: String(modalidad),
        agenda: agendaOk.agenda,
        fechaAgenda: agendaOk.fechaAgenda,
        metodoPago: String(metodoPago),
        subtotal,
        costoEnvio,
        total,
        clienteId: locals.cliente?.id ?? null,
      },
      validados,
    );
  } catch (e) {
    await moverStock(validados, 1); // el pedido no se creó: se devuelve el stock
    throw e;
  }

  // Mails de confirmación (best-effort: no bloquean ni rompen el pedido).
  await enviarMailsPedido({
    numero,
    nombre: String(nombre),
    email: String(email),
    celular: String(celular),
    direccion: modalidad === "entrega" ? String(direccion) : null,
    notas: notas ? String(notas) : null,
    modalidad: String(modalidad),
    agenda: agendaOk.agenda,
    fechaAgenda: agendaOk.fechaAgenda,
    metodoPago: String(metodoPago),
    subtotal,
    costoEnvio,
    total,
    items: validados,
  });

  return json({ numero }, 200);
};
