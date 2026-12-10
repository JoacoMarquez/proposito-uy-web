import { defineMiddleware } from "astro:middleware";
import { validateToken, SESSION_COOKIE } from "./lib/auth";
import { validarSesionCliente, CLIENTE_COOKIE } from "./lib/cliente-auth";
import { esCacheable, cacheDelBorde, paraNavegador, paraGuardar } from "./lib/cache-paginas";

export const onRequest = defineMiddleware(async (context, next) => {
  const { url, cookies } = context;

  // Páginas públicas para visitantes sin sesión: copia del borde de Cloudflare
  // (ver lib/cache-paginas.ts). Evita renderizar en cada visita (Error 1102).
  const tieneSesion = cookies.has(CLIENTE_COOKIE) || cookies.has(SESSION_COOKIE);
  const cache = cacheDelBorde();
  if (cache && esCacheable(context.request.method, url.pathname, tieneSesion)) {
    const clave = new Request(url.origin + url.pathname + url.search);
    const hit = await cache.match(clave);
    if (hit) return paraNavegador(hit, "HIT");
    context.locals.cliente = null;
    context.locals.adminUser = null;
    const res = await next();
    const copia = paraGuardar(res);
    if (copia) {
      const guardar = cache.put(clave, copia);
      const ctx = (context.locals as any).cfContext;
      if (ctx?.waitUntil) ctx.waitUntil(guardar);
      else await guardar;
    }
    return paraNavegador(res, "MISS");
  }

  // Sesión de cliente (solo si hay cookie → no consulta la base en el build/prerender).
  const clienteToken = cookies.get(CLIENTE_COOKIE)?.value;
  const cliente = clienteToken ? await validarSesionCliente(clienteToken) : null;
  context.locals.cliente = cliente
    ? { id: cliente.id, email: cliente.email, nombre: cliente.nombre }
    : null;

  // Sesión de admin: se valida siempre que exista la cookie (una sola consulta,
  // y solo para quien la tiene). Así el sitio público puede ofrecer un acceso
  // directo al panel a los administradores logueados, sin costo para el resto.
  const adminToken = cookies.get(SESSION_COOKIE)?.value;
  const adminUser = adminToken ? await validateToken(adminToken) : null;
  context.locals.adminUser = adminUser ? { id: adminUser.id, email: adminUser.email } : null;

  // Protección del panel /admin.
  if (url.pathname.startsWith("/admin")) {
    // Páginas públicas del panel: login y recuperación de contraseña.
    const esPublica =
      url.pathname === "/admin/login" ||
      url.pathname === "/admin/recuperar" ||
      url.pathname === "/admin/restablecer";

    if (!adminUser && !esPublica) return context.redirect("/admin/login");
    if (adminUser && url.pathname === "/admin/login") return context.redirect("/admin");
  }

  return next();
});
