// Bitácora técnica del POS: lo que hay que saber para supervisarlo sin estar ahí.
// Registrar nunca frena ni daña una venta: se guarda aparte y, si falla, se ignora.
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from './db';
import type { UsuarioSesion } from './auth';

export type TipoEvento =
  | 'error' // falla del servidor (5xx)
  | 'pantalla' // falla de una página en el navegador
  | 'carta' // la carta envió un pedido y el POS no lo recibió
  | 'rechazo' // el POS no dejó hacer algo y mostró un mensaje
  | 'lento' | 'corte' | 'reintento' | 'ingreso' | 'ingreso_fallido' | 'arranque' | 'copia' | 'inicio';
type Datos = { usuarioId?: number | null; ruta?: string; codigo?: number; ms?: number; mensaje?: string };

const LENTO_MS = 3000;
const POR_MINUTO = 120; // tope: una avalancha de errores no llena la base
const DIAS = 30;
let minuto = 0, enMinuto = 0;

export function registrar(tipo: TipoEvento, d: Datos = {}) {
  const ahora = Math.floor(Date.now() / 60_000);
  if (ahora !== minuto) { minuto = ahora; enMinuto = 0; }
  if (++enMinuto > POR_MINUTO) return;
  prisma.evento.create({ data: { tipo, ...d, mensaje: d.mensaje?.slice(0, 300) } }).catch(() => {});
}

// ---------- Quién está usando el POS (en memoria, desde el último arranque) ----------
type Visto = { nombre: string; rol: string; en: number; accionEn: number | null; equipo: string };
export const vistos = new Map<number, Visto>();
export function anotarVisto(req: FastifyRequest, u: UsuarioSesion, accion: boolean) {
  const ua = req.headers['user-agent'] ?? '';
  const navegador = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'otro navegador';
  const sistema = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone o iPad' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : 'otro equipo';
  const ahora = Date.now();
  vistos.set(u.id, { nombre: u.nombre, rol: u.rol, en: ahora, accionEn: accion ? ahora : vistos.get(u.id)?.accionEn ?? null, equipo: `${navegador} en ${sistema}` });
}

// ---------- Velocidad: últimas respuestas ----------
const tiempos: number[] = [];
/** Milisegundos que tardan 95 de cada 100 respuestas recientes (null si no hay). */
export function velocidad(): number | null {
  if (!tiempos.length) return null;
  const orden = [...tiempos].sort((a, b) => a - b);
  return Math.round(orden[Math.floor((orden.length - 1) * 0.95)]);
}

/** Después de cada respuesta de la API (no retrasa a quien la pidió). */
export async function alResponder(req: FastifyRequest, reply: FastifyReply) {
  const ruta = req.routeOptions.url;
  if (!ruta) return;
  const codigo = reply.statusCode, ms = Math.round(reply.elapsedTime);
  const d = { usuarioId: req.usuario?.id, ruta: `${req.method} ${ruta}`, codigo, ms, mensaje: req.fallo ?? undefined };
  if (codigo >= 500) return registrar(ruta.startsWith('/api/publico/') ? 'carta' : 'error', d);
  if (!ruta.startsWith('/api/') || /^\/api\/(copia|monitor|falla|login)/.test(ruta)) return;
  tiempos.push(ms);
  if (tiempos.length > 500) tiempos.shift();
  if (codigo >= 400 && codigo !== 401) return registrar(ruta.startsWith('/api/publico/') ? 'carta' : 'rechazo', d);
  if (ms > LENTO_MS) registrar('lento', d);
}

// ---------- Arranques y apagones ----------
export const arrancoEn = new Date();
/** Cada minuto deja constancia de que el POS está vivo; al arrancar se sabe cuánto estuvo apagado. */
export async function vigilar() {
  const latir = () => {
    const valor = new Date().toISOString();
    return prisma.ajuste.upsert({ where: { clave: 'latido' }, create: { clave: 'latido', valor }, update: { valor } });
  };
  try {
    const previo = await prisma.ajuste.findUnique({ where: { clave: 'latido' } });
    const min = previo ? Math.floor((Date.now() - new Date(previo.valor).getTime()) / 60_000) : 0;
    registrar('arranque', { ms: min > 3 ? min * 60_000 : 0, mensaje: min > 3 ? `Estuvo apagado unos ${min} minutos` : 'Reinicio normal' });
    await latir();
  } catch { /* la base aún no responde */ }
  const podar = () => prisma.evento.deleteMany({ where: { creadoEn: { lt: new Date(Date.now() - DIAS * 86_400_000) } } }).catch(() => {});
  void podar();
  setInterval(() => void latir().catch(() => {}), 60_000).unref();
  setInterval(() => void podar(), 12 * 3_600_000).unref();
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Motivo de la respuesta con error, para la bitácora. */
    fallo: string | null;
  }
}
