// Caché en el borde de Cloudflare para las páginas públicas (dic 2026).
//
// Motivo: en horas de tráfico el Worker cortaba Inicio y los catálogos con el
// Error 1102 (excedió el límite de CPU por visita). Renderizar esas páginas
// cuesta cerca del límite; guardando el HTML ya armado por unos segundos, la
// mayoría de las visitas lo reciben sin renderizar ni consultar Neon.
//
// Solo se cachea lo que es igual para todos: GET a rutas públicas, de visitantes
// sin sesión (ni cliente ni admin), respuestas 200 HTML sin Set-Cookie. Quien
// tiene sesión (por ej. el admin editando) siempre ve la versión al día; el
// resto la ve con hasta TTL_SEGUNDOS de atraso. El stock se vuelve a validar en
// el checkout, así que unos segundos de atraso no permiten vender de más.

export const TTL_SEGUNDOS = 60;

const EXACTAS = new Set(["/", "/nosotros", "/preguntas", "/retornables", "/nutricional", "/contacto"]);
const PREFIJOS = ["/tienda", "/cultivo", "/producto/", "/recetario", "/legales/"];

export function esCacheable(metodo: string, pathname: string, tieneSesion: boolean): boolean {
  if (metodo !== "GET" || tieneSesion) return false;
  return EXACTAS.has(pathname) || PREFIJOS.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"));
}

// `caches.default` solo existe en el runtime de Workers (no en `astro dev`).
export function cacheDelBorde(): Cache | undefined {
  return (globalThis as any).caches?.default;
}

// Respuesta al navegador: sin caché propia del navegador, así al iniciar sesión
// o cambiar algo en el panel no queda una copia vieja en el dispositivo.
export function paraNavegador(res: Response, estado: "HIT" | "MISS"): Response {
  const r = new Response(res.body, res);
  r.headers.set("Cache-Control", "no-cache");
  r.headers.set("X-Cache-Pagina", estado);
  return r;
}

// Copia que se guarda en el borde, con su vencimiento.
export function paraGuardar(res: Response): Response | null {
  if (res.status !== 200) return null;
  if (res.headers.has("Set-Cookie")) return null;
  if (!(res.headers.get("Content-Type") ?? "").includes("text/html")) return null;
  const copia = new Response(res.clone().body, res);
  copia.headers.set("Cache-Control", `public, max-age=${TTL_SEGUNDOS}`);
  return copia;
}
