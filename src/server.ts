try {
  process.loadEnvFile(); // carga .env si existe (en producción las variables vienen del entorno)
} catch {}

import path from 'node:path';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { rutasAuth, usuarioDeSesion } from './auth';
import { rutasVentas } from './routes/ventas';
import { rutasAdmin } from './routes/admin';
import { rutasCaja } from './routes/caja';
import { rutasCuentas } from './routes/cuentas';
import { rutasAjustes } from './routes/ajustes';
import { rutasComandas } from './routes/comandas';
import { rutasPedidosMesa } from './routes/pedidos-mesa';
import { rutasGastos } from './routes/gastos';
import { rutasClientes } from './routes/clientes';
import { rutasCopia } from './routes/copia';
import { rutasInicio } from './routes/inicio';
import { puedeMonitorear, rutasMonitor } from './routes/monitor';
import { alResponder, anotarVisto, vigilar } from './eventos';
import { prisma } from './db';
import { ErrorHttp } from './util';

const RAIZ = path.join(__dirname, '..');
const VISTAS = path.join(RAIZ, 'views');

const secreto = process.env.SESSION_SECRET;
if (!secreto && process.env.NODE_ENV === 'production') {
  throw new Error('Falta SESSION_SECRET');
}

// trustProxy: detrás de Railway, la IP real del cliente viene en X-Forwarded-For (límite de pedidos por dispositivo).
const app = Fastify({ logger: { level: 'warn' }, trustProxy: true });

app.register(cookie, { secret: secreto ?? 'solo-para-desarrollo-local' });
app.register(fastifyStatic, { root: path.join(RAIZ, 'public'), prefix: '/static/' });

app.decorateRequest('usuario', null);
app.decorateRequest('fallo', null);
app.addHook('onResponse', alResponder);

// Toda la API exige sesión, salvo el login.
app.addHook('preHandler', async (req, reply) => {
  // Sin sesión: el login y lo público (la carta de las mesas envía pedidos).
  if (!req.url.startsWith('/api/') || req.url.startsWith('/api/login') || req.url.startsWith('/api/publico/')) return;
  // Solo las acciones alargan la sesión; una pantalla olvidada que se actualiza sola, no.
  const accion = req.method !== 'GET' && !req.url.startsWith('/api/logout');
  const u = await usuarioDeSesion(req, accion ? reply : undefined);
  if (!u) return reply.code(401).send({ error: 'Sesión no iniciada' });
  // La sesión es una cookie por navegador: si en otra pestaña entró otra persona, esta pantalla
  // sigue creyendo que es la anterior. Se frena antes de hacer nada a nombre de quien no es.
  const pantalla = req.headers['x-usuario'];
  if (typeof pantalla === 'string' && pantalla && Number(pantalla) !== u.id && !/^\/api\/(me|logout|falla)(\/|\?|$)/.test(req.url)) {
    return reply.code(409).send({
      error: `Entraste como ${u.nombre} en otra pestaña. Esta pantalla era de otro usuario.`,
      sesionCambiada: { nombre: u.nombre, rol: u.rol },
    });
  }
  // Cocina solo usa su tablero: nada de ventas, caja, cuentas ni dinero.
  if (u.rol === 'COCINA' && !/^\/api\/(comandas|me|logout|falla)(\/|\?|$)/.test(req.url)) {
    return reply.code(403).send({ error: 'Tu usuario solo tiene acceso a la pantalla de comandas' });
  }
  req.usuario = u;
  anotarVisto(req, u, accion && !req.url.startsWith('/api/falla'));
});

app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
  req.fallo = err.message;
  if (err instanceof ErrorHttp) return reply.code(err.codigo).send({ error: err.message });
  if (err.statusCode && err.statusCode < 500) {
    return reply.code(err.statusCode).send({ error: 'Solicitud inválida' });
  }
  app.log.error(err);
  return reply.code(500).send({ error: 'Error interno. Intenta de nuevo.' });
});

app.register(rutasAuth);
app.register(rutasVentas);
app.register(rutasCaja);
app.register(rutasCuentas);
app.register(rutasAjustes);
app.register(rutasComandas);
app.register(rutasPedidosMesa);
app.register(rutasGastos);
app.register(rutasClientes);
app.register(rutasCopia);
app.register(rutasInicio);
app.register(rutasMonitor);
app.register(rutasAdmin);

// Páginas: el servidor decide qué área puede abrir cada rol.
const inicioDe = (rol: string) => (rol === 'COCINA' ? '/cocina' : '/ventas');

function pagina(archivo: string, soloAdmin = false, paraCocina = false) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const u = await usuarioDeSesion(req);
    if (!u) return reply.redirect('/login');
    if (u.rol === 'COCINA' && !paraCocina) return reply.redirect('/cocina');
    if (soloAdmin && u.rol !== 'ADMIN') return reply.redirect('/ventas');
    return reply.header('Cache-Control', 'no-store').sendFile(archivo, VISTAS);
  };
}

app.get('/', async (req, reply) => {
  const u = await usuarioDeSesion(req);
  return reply.redirect(u ? inicioDe(u.rol) : '/login');
});
app.get('/login', async (req, reply) => {
  const u = await usuarioDeSesion(req);
  return u ? reply.redirect(inicioDe(u.rol)) : reply.sendFile('login.html', VISTAS);
});
app.get('/ventas', pagina('ventas.html'));
app.get('/admin', pagina('admin.html', true));
// Tablero de comandas: cocina, y también caja o administración (por ejemplo en un televisor).
app.get('/cocina', pagina('cocina.html', false, true));

// Monitoreo: solo para quien instaló el POS (MONITOR_USUARIO, por defecto "david").
app.get('/monitor', async (req, reply) => {
  const u = await usuarioDeSesion(req);
  if (!u) return reply.redirect('/login?ir=monitor');
  if (!puedeMonitorear(u)) return reply.redirect(inicioDe(u.rol));
  return reply.header('Cache-Control', 'no-store').sendFile('monitor.html', VISTAS);
});

// Para un vigilante externo (avisa si el POS o su base dejan de responder). No revela nada.
let salud = { en: 0, ok: true };
app.get('/salud', async (_req, reply) => {
  if (Date.now() - salud.en > 5000) {
    const ok = await Promise.race([
      prisma.$queryRaw`SELECT 1`.then(() => true, () => false),
      new Promise<boolean>((r) => setTimeout(() => r(false), 4000).unref()),
    ]);
    salud = { en: Date.now(), ok };
  }
  return reply.code(salud.ok ? 200 : 503).header('Cache-Control', 'no-store').send({ ok: salud.ok });
});

app.listen({ port: Number(process.env.PORT) || 3100, host: '0.0.0.0' }).then(
  (url) => {
    console.log(`POS Río Vivo en ${url}`);
    vigilar().catch((err) => app.log.error(err)); // si falla, el POS sigue
  },
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
