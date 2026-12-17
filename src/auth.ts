// Sesión por cookie firmada httpOnly. El rol se lee de la base en cada petición,
// así un usuario desactivado pierde el acceso de inmediato.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Rol } from '@prisma/client';
import { prisma } from './db';
import { registrar } from './eventos';
import { ErrorHttp, objeto } from './util';

const COOKIE = 'pos_sesion';
const DURACION_S = 12 * 60 * 60; // un turno largo
const HASH_SEÑUELO = bcrypt.hashSync('sin-usuario', 10);

// La cookie lleva una huella de la clave: al cambiarla se cierran las sesiones que estaban abiertas.
const huella = (claveHash: string) => createHash('sha256').update(claveHash).digest('hex').slice(0, 16);

function ponerSesion(reply: FastifyReply, u: { id: number; claveHash: string }) {
  reply.setCookie(COOKIE, `${u.id}.${Date.now() + DURACION_S * 1000}.${huella(u.claveHash)}`, {
    signed: true,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: DURACION_S,
  });
}

// Intentos de ingreso fallidos, en memoria: por usuario y equipo, y un tope más alto por usuario.
const VENTANA_MS = 10 * 60 * 1000;
const fallos = new Map<string, { n: number; hasta: number }>();
const bloqueado = (clave: string, tope: number) => {
  const f = fallos.get(clave);
  return Boolean(f && f.hasta > Date.now() && f.n >= tope);
};
function anotarFallo(clave: string) {
  const ahora = Date.now();
  if (fallos.size > 5000) for (const [k, f] of fallos) if (f.hasta <= ahora) fallos.delete(k);
  const f = fallos.get(clave);
  if (f && f.hasta > ahora) f.n++;
  else fallos.set(clave, { n: 1, hasta: ahora + VENTANA_MS });
}

export interface UsuarioSesion {
  id: number;
  usuario: string;
  nombre: string;
  rol: Rol;
  puedeAbonar: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    usuario: UsuarioSesion | null;
  }
}

/** Usuario de la cookie. Con `renovar`, el turno se alarga mientras se esté trabajando. */
export async function usuarioDeSesion(req: FastifyRequest, renovar?: FastifyReply): Promise<UsuarioSesion | null> {
  const cruda = req.cookies[COOKIE];
  if (!cruda) return null;
  const { valid, value } = req.unsignCookie(cruda);
  if (!valid || !value) return null;
  const [idTexto, expiraTexto, marca] = value.split('.');
  const id = Number(idTexto), expira = Number(expiraTexto);
  if (!id || !expira || Date.now() > expira) return null;
  const u = await prisma.usuario.findUnique({ where: { id } });
  if (!u || !u.activo || marca !== huella(u.claveHash)) return null;
  if (renovar && expira - Date.now() < (DURACION_S - 600) * 1000) ponerSesion(renovar, u);
  return { id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol, puedeAbonar: u.rol === 'ADMIN' || u.puedeAbonar };
}

export async function soloAdmin(req: FastifyRequest, reply: FastifyReply) {
  if (req.usuario?.rol !== 'ADMIN') return reply.code(403).send({ error: 'Solo para administradores' });
}

export async function rutasAuth(app: FastifyInstance) {
  app.post('/api/login', async (req, reply) => {
    const b = objeto(req.body);
    const usuario = typeof b.usuario === 'string' ? b.usuario.trim().toLowerCase() : '';
    const clave = typeof b.clave === 'string' ? b.clave : '';
    const porEquipo = `${usuario}|${req.ip}`;
    if (bloqueado(porEquipo, 8) || bloqueado(usuario, 60)) {
      throw new ErrorHttp(429, 'Demasiados intentos. Espera 10 minutos o pide a un administrador que cambie la contraseña.');
    }
    const u = usuario ? await prisma.usuario.findUnique({ where: { usuario } }) : null;
    // Siempre se compara contra un hash para no revelar por tiempo si el usuario existe.
    const hash = u?.claveHash ?? HASH_SEÑUELO;
    const coincide = await bcrypt.compare(clave, hash);
    if (!u || !u.activo || !coincide) {
      anotarFallo(porEquipo);
      anotarFallo(usuario);
      // Sin el texto escrito: a veces ponen la contraseña en el campo del usuario.
      registrar('ingreso_fallido', { usuarioId: u?.id, mensaje: !u ? 'Usuario que no existe' : !u.activo ? 'Usuario desactivado' : 'Contraseña equivocada' });
      throw new ErrorHttp(401, 'Usuario o contraseña incorrectos');
    }
    fallos.delete(porEquipo);

    ponerSesion(reply, u);
    registrar('ingreso', { usuarioId: u.id });
    return { usuario: u.usuario, nombre: u.nombre, rol: u.rol };
  });

  app.post('/api/logout', async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/me', async (req) => req.usuario);
}
