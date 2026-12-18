// Monitoreo: una sola pantalla para quien instaló el POS (MONITOR_USUARIO), solo de lectura.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import bcrypt from 'bcryptjs';
import { prisma } from '../db';
import { arrancoEn, registrar, velocidad, vistos } from '../eventos';
import { ErrorHttp, UN_DIA_MS, ZONA, hoy, inicioDelDia, objeto, texto } from '../util';
import { conCuadre } from './caja';

const USUARIO = (process.env.MONITOR_USUARIO ?? 'david').trim().toLowerCase();
export const puedeMonitorear = (u: { usuario: string; rol: string } | null) => u?.rol === 'ADMIN' && u.usuario === USUARIO;

// Contraseñas del arranque: están escritas en el repositorio. Se compara una vez por contraseña guardada.
const INICIALES: Record<string, string> = { admin: 'admin1234', caja: 'caja1234' };
const revisadas = new Map<string, boolean>();
async function usaInicial(u: { usuario: string; claveHash: string }) {
  const inicial = INICIALES[u.usuario];
  if (!inicial || u.claveHash === '!') return false;
  if (!revisadas.has(u.claveHash)) revisadas.set(u.claveHash, await bcrypt.compare(inicial, u.claveHash));
  return revisadas.get(u.claveHash)!;
}

type Alerta = { nivel: 'grave' | 'aviso'; titulo: string; detalle: string; ir?: { texto: string; href: string } };
const pesos = (n: number) => `$\u00a0${n.toLocaleString('es-CO')}`;
const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export async function rutasMonitor(app: FastifyInstance) {
  // Fallas que ocurren en el navegador de quien está trabajando.
  app.post('/api/falla', async (req) => {
    const b = objeto(req.body);
    const tipo = b.tipo === 'corte' ? 'corte' : 'pantalla';
    const ms = typeof b.ms === 'number' && Number.isFinite(b.ms) ? Math.min(Math.max(0, Math.round(b.ms)), 86_400_000) : undefined;
    registrar(tipo, { usuarioId: req.usuario!.id, ruta: texto(b.pagina, 'Página', 1, 60), ms, mensaje: typeof b.mensaje === 'string' ? b.mensaje : undefined });
    return { ok: true };
  });

  const soloMonitor = async (req: FastifyRequest, _reply: FastifyReply) => {
    if (!puedeMonitorear(req.usuario)) throw new ErrorHttp(404, 'No encontrado');
  };

  app.get('/api/monitor', { preHandler: soloMonitor }, async () => {
    const t0 = Date.now();
    await prisma.$queryRaw`SELECT 1`;
    const baseMs = Date.now() - t0;

    const ahora = new Date();
    const inicioHoy = inicioDelDia(hoy());
    const ayer = new Date(inicioHoy.getTime() - UN_DIA_MS);
    const hace24 = new Date(ahora.getTime() - UN_DIA_MS);
    const semana = new Date(inicioHoy.getTime() - 6 * UN_DIA_MS);
    const activas = { estado: 'ACTIVA' as const };

    const [
      [{ tamano }], ventasHoy, ventasAyer, porHora, anuladasHoy, descuentosHoy, abonosHoy, cajasAbiertas, cajasCerradas, cuentas,
      pedidosPend, porDiaVentas, porDiaPedidos, porDiaFallas, usuarios, ultimasVentas, eventos, conteo24, rechazos, ultimaCopia, sinStock,
    ] = await Promise.all([
      prisma.$queryRaw<{ tamano: bigint }[]>`SELECT pg_database_size(current_database()) AS tamano`,
      prisma.venta.aggregate({ where: { ...activas, creadaEn: { gte: inicioHoy } }, _sum: { total: true }, _count: true, _max: { creadaEn: true } }),
      // Ayer hasta esta misma hora: comparar un día a medias con uno completo engaña.
      prisma.venta.aggregate({ where: { ...activas, creadaEn: { gte: ayer, lt: hace24 } }, _sum: { total: true }, _count: true }),
      prisma.$queryRaw<{ h: number; n: bigint; total: bigint }[]>`
        SELECT EXTRACT(HOUR FROM "creadaEn" AT TIME ZONE ${ZONA})::int AS h, COUNT(*) AS n, SUM(total) AS total
        FROM "Venta" WHERE estado = 'ACTIVA' AND "creadaEn" >= ${inicioHoy} GROUP BY 1 ORDER BY 1`,
      prisma.venta.findMany({
        where: { estado: 'ANULADA', anuladaEn: { gte: inicioHoy } }, orderBy: { anuladaEn: 'desc' }, take: 10,
        select: { id: true, total: true, anuladaEn: true, motivoAnulacion: true, anuladaPor: { select: { nombre: true } } },
      }),
      prisma.venta.aggregate({ where: { ...activas, descuento: { gt: 0 }, creadaEn: { gte: inicioHoy } }, _sum: { descuento: true }, _count: true }),
      prisma.abono.aggregate({ where: { estado: 'ACTIVO', creadoEn: { gte: inicioHoy } }, _sum: { monto: true }, _count: true }),
      prisma.sesionCaja.findMany({ where: { estado: 'ABIERTA' }, orderBy: { id: 'asc' }, include: { usuario: { select: { nombre: true } } } }),
      prisma.sesionCaja.findMany({
        where: { estado: 'CERRADA', cerradaEn: { gte: semana } }, orderBy: { cerradaEn: 'desc' }, take: 10,
        select: { id: true, cerradaEn: true, diferencia: true, efectivoContado: true, nota: true, usuario: { select: { nombre: true } } },
      }),
      prisma.cuenta.findMany({ where: { estado: 'ABIERTA' }, orderBy: { abiertaEn: 'asc' }, select: { id: true, nombre: true, abiertaEn: true, reservaDia: true, llegadaEn: true } }),
      prisma.pedidoMesa.findMany({ where: { estado: 'PENDIENTE' }, orderBy: { id: 'asc' }, select: { id: true, creadoEn: true, cliente: true, mesa: true } }),
      prisma.$queryRaw<{ dia: string; n: bigint; total: bigint }[]>`
        SELECT to_char("creadaEn" AT TIME ZONE ${ZONA}, 'YYYY-MM-DD') AS dia, COUNT(*) AS n, SUM(total) AS total
        FROM "Venta" WHERE estado = 'ACTIVA' AND "creadaEn" >= ${semana} GROUP BY 1`,
      prisma.$queryRaw<{ dia: string; n: bigint; rechazados: bigint; seg: number | null }[]>`
        SELECT to_char("creadoEn" AT TIME ZONE ${ZONA}, 'YYYY-MM-DD') AS dia, COUNT(*) AS n,
               COUNT(*) FILTER (WHERE estado = 'RECHAZADO') AS rechazados,
               (percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM "atendidoEn" - "creadoEn")))::float8 AS seg
        FROM "PedidoMesa" WHERE "creadoEn" >= ${semana} GROUP BY 1`,
      prisma.$queryRaw<{ dia: string; n: bigint }[]>`
        SELECT to_char("creadoEn" AT TIME ZONE ${ZONA}, 'YYYY-MM-DD') AS dia, COUNT(*) AS n
        FROM "Evento" WHERE tipo IN ('error', 'pantalla', 'carta') AND "creadoEn" >= ${semana} GROUP BY 1`,
      prisma.usuario.findMany({ where: { activo: true }, orderBy: { id: 'asc' }, select: { id: true, usuario: true, nombre: true, rol: true, claveHash: true } }),
      prisma.venta.findMany({
        orderBy: { id: 'desc' }, take: 12,
        select: { id: true, creadaEn: true, total: true, estado: true, metodoPago: true, referencia: true, usuario: { select: { nombre: true } } },
      }),
      prisma.evento.findMany({ where: { tipo: { not: 'rechazo' } }, orderBy: { id: 'desc' }, take: 60 }),
      prisma.evento.groupBy({ by: ['tipo'], where: { creadoEn: { gte: hace24 } }, _count: true }),
      prisma.$queryRaw<{ ruta: string; mensaje: string | null; n: bigint; ultima: Date }[]>`
        SELECT ruta, mensaje, COUNT(*) AS n, MAX("creadoEn") AS ultima FROM "Evento"
        WHERE tipo = 'rechazo' AND "creadoEn" >= ${semana} GROUP BY 1, 2 ORDER BY n DESC, ultima DESC LIMIT 12`,
      prisma.evento.findFirst({ where: { tipo: 'copia' }, orderBy: { id: 'desc' } }),
      prisma.producto.findMany({ where: { activo: true, seVende: true, controlaStock: true, stock: { lte: 0 } }, select: { nombre: true }, orderBy: { nombre: 'asc' } }),
    ]);

    const n24 = Object.fromEntries(conteo24.map((c) => [c.tipo, c._count])) as Record<string, number | undefined>;
    const nombreDe = new Map(usuarios.map((u) => [u.id, u.nombre]));
    const cajas = await Promise.all(cajasAbiertas.map(async (c) => {
      const { cuadre } = await conCuadre(prisma, c);
      return { id: c.id, usuario: c.usuario.nombre, abiertaEn: c.abiertaEn, deOtroDia: c.abiertaEn < inicioHoy, ventas: cuadre.ventas, total: cuadre.totalVentas, efectivoEsperado: cuadre.efectivoEsperado };
    }));

    // ---------- Lo que hay que mirar, de lo más grave a lo menos ----------
    const alertas: Alerta[] = [];
    const grave = (titulo: string, detalle: string, ir?: Alerta['ir']) => alertas.push({ nivel: 'grave', titulo, detalle, ir });
    const leve = (titulo: string, detalle: string, ir?: Alerta['ir']) => alertas.push({ nivel: 'aviso', titulo, detalle, ir });
    const bitacora = { texto: 'Ver bitácora', href: '#bitacora' };

    const demorados = pedidosPend.filter((p) => ahora.getTime() - p.creadoEn.getTime() > 10 * 60_000);
    if (demorados.length) {
      const min = Math.floor((ahora.getTime() - demorados[0].creadoEn.getTime()) / 60_000);
      grave(cuantos(demorados.length, 'pedido sin atender', 'pedidos sin atender'), `El más antiguo lleva ${min < 120 ? `${min} minutos` : `${Math.floor(min / 60)} horas`}. Llama a recepción.`, { texto: 'Ver pedidos', href: '/ventas' });
    }
    if (n24.carta) grave(`${cuantos(n24.carta, 'pedido de la carta no entró', 'pedidos de la carta no entraron')} al POS`, 'En las últimas 24 horas. Pide a recepción que los busque en WhatsApp.', bitacora);
    if (n24.error) grave(cuantos(n24.error, 'falla del servidor', 'fallas del servidor'), 'En las últimas 24 horas. La persona vio "Error interno".', bitacora);
    if (n24.pantalla) leve(cuantos(n24.pantalla, 'falla en una pantalla', 'fallas en pantallas'), 'En las últimas 24 horas, en el navegador de quien trabajaba.', bitacora);
    const conInicial = [];
    for (const u of usuarios) if (await usaInicial(u)) conInicial.push(u.usuario);
    if (conInicial.length) grave(`${conInicial.join(' y ')} con la contraseña inicial`, 'Está escrita en el código del repositorio: cualquiera podría entrar.', { texto: 'Cambiarla', href: '/admin' });
    const viejas = cajas.filter((c) => c.deOtroDia);
    if (viejas.length) leve(cuantos(viejas.length, 'caja abierta desde otro día', 'cajas abiertas desde otro día'), `${viejas.map((c) => c.usuario).join(', ')}. Debe cerrarse con su conteo.`, { texto: 'Ver cajas', href: '/admin' });
    const descuadradas = cajasCerradas.filter((x) => x.cerradaEn! >= hace24 && x.diferencia);
    if (descuadradas.length) {
      leve(cuantos(descuadradas.length, 'caja no cuadró al cerrar', 'cajas no cuadraron al cerrar'), descuadradas.slice(0, 3)
        .map((c) => `${c.usuario.nombre}: ${c.diferencia! < 0 ? 'faltaron' : 'sobraron'} ${pesos(Math.abs(c.diferencia!))}`).join(' · '), { texto: 'Ver cierres', href: '#cierres' });
    }
    if (!ultimaCopia || ultimaCopia.creadoEn < hace24) {
      leve('Falta la copia de seguridad', ultimaCopia ? 'La última descarga tiene más de 24 horas.' : 'Todavía no se ha descargado ninguna.', { texto: 'Descargarla', href: '/admin' });
    }
    if ((n24.ingreso_fallido ?? 0) >= 10) leve(`${n24.ingreso_fallido} intentos de ingreso fallidos`, 'En 24 horas. Puede ser alguien adivinando contraseñas o un olvido.', bitacora);
    const largas = cuentas.filter((c) => !(c.reservaDia && !c.llegadaEn) && ahora.getTime() - c.abiertaEn.getTime() > 2 * UN_DIA_MS);
    if (largas.length) leve(cuantos(largas.length, 'cuenta abierta hace más de 2 días', 'cuentas abiertas hace más de 2 días'), largas.slice(0, 4).map((c) => c.nombre).join(', '), { texto: 'Ver cuentas', href: '/ventas' });
    const sinClave = usuarios.filter((u) => u.claveHash === '!');
    if (sinClave.length) leve(`${sinClave.map((u) => u.nombre).join(', ')} sin contraseña`, 'No puede entrar hasta que se le asigne una.', { texto: 'Asignarla', href: '/admin' });
    if (sinStock.length) leve(cuantos(sinStock.length, 'producto agotado', 'productos agotados'), sinStock.slice(0, 5).map((p) => p.nombre).join(', '), { texto: 'Ver inventario', href: '/admin' });
    if (baseMs > 500) leve('La base de datos está lenta', `Tardó ${baseMs} ms en responder.`);

    const dias = Array.from({ length: 7 }, (_, i) => new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date(inicioHoy.getTime() - i * UN_DIA_MS)));
    alertas.sort((a, b) => Number(b.nivel === 'grave') - Number(a.nivel === 'grave'));
    return {
      ahora, alertas,
      sistema: {
        version: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null, arrancoEn, baseMs, p95Ms: velocidad(), tamano: Number(tamano),
        cortes: n24.corte ?? 0, reintentos: n24.reintento ?? 0, lentas: n24.lento ?? 0, copiaEn: ultimaCopia?.creadoEn ?? null,
      },
      hoy: {
        total: ventasHoy._sum.total ?? 0, ventas: ventasHoy._count, ultimaVenta: ventasHoy._max.creadaEn,
        ayer: { total: ventasAyer._sum.total ?? 0, ventas: ventasAyer._count },
        porHora: porHora.map((h) => ({ h: h.h, n: Number(h.n), total: Number(h.total) })),
        anuladas: anuladasHoy, descuentos: { n: descuentosHoy._count, total: descuentosHoy._sum.descuento ?? 0 },
        abonos: { n: abonosHoy._count, total: abonosHoy._sum.monto ?? 0 },
        cuentas: cuentas.length, pedidosPendientes: pedidosPend.length,
      },
      cajas, cajasCerradas,
      personas: [...vistos].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.en - a.en),
      dias: dias.map((dia) => {
        const v = porDiaVentas.find((x) => x.dia === dia), p = porDiaPedidos.find((x) => x.dia === dia);
        return {
          dia, ventas: Number(v?.n ?? 0), total: Number(v?.total ?? 0), pedidos: Number(p?.n ?? 0), rechazados: Number(p?.rechazados ?? 0),
          atencionSeg: p?.seg ?? null, fallas: Number(porDiaFallas.find((x) => x.dia === dia)?.n ?? 0),
        };
      }),
      ultimasVentas,
      eventos: eventos.map((e) => ({ ...e, usuario: e.usuarioId ? nombreDe.get(e.usuarioId) ?? null : null })),
      rechazos: rechazos.map((r) => ({ ...r, n: Number(r.n) })),
    };
  });
}
