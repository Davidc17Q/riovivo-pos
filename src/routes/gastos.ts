// Gastos (solo administradores): facturas y cuentas de cobro de proveedores. Se registran al
// recibirlas y pueden quedar pendientes hasta pagarlas (muchas se pagan al mes siguiente).
// Si se pagan con efectivo del cajón, restan del efectivo esperado de esa caja.
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { unaVez } from '../operacion';
import { soloAdmin } from '../auth';
import { ErrorHttp, entero, fecha, hoy, idDeUrl, objeto, opcion, texto } from '../util';

type Tx = Prisma.TransactionClient;
const METODOS = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'] as const;
const VALOR_MAXIMO = 500_000_000;
const FOTO_MAXIMA = 3 * 1024 * 1024; // bytes, ya comprimida en el navegador
const TIPOS_FOTO = ['image/jpeg', 'image/png', 'image/webp'];

// "¿En qué se va la plata?": una sola por factura.
const CATEGORIAS = [
  'Insumos del spa', 'Alimentos y bebidas', 'Aseo', 'Servicios públicos', 'Mantenimiento',
  'Nómina', 'Arriendo', 'Transporte', 'Impuestos', 'Otros',
] as const;

// Nunca se manda la foto en los listados: se pide aparte.
const sinFoto = {
  id: true, creadoEn: true, proveedor: true, concepto: true, categoria: true, numero: true, valor: true, fecha: true, vence: true,
  nota: true, estado: true, pagadoEn: true, metodoPago: true, cajaId: true, fotoTipo: true,
  creadoPor: { select: { nombre: true } },
  pagadoPor: { select: { nombre: true } },
  caja: { select: { id: true, usuario: { select: { nombre: true } } } },
} as const;

const opcional = (v: unknown, campo: string, max: number) => (typeof v === 'string' && v.trim() ? texto(v.trim(), campo, 1, max) : null);

function datosGasto(b: Record<string, unknown>) {
  const vence = typeof b.vence === 'string' && b.vence ? fecha(b.vence, 'Vence') : null;
  const f = typeof b.fecha === 'string' && b.fecha ? fecha(b.fecha, 'Fecha de la factura') : hoy();
  if (vence && vence < f) throw new ErrorHttp(400, 'La fecha de pago no puede ser anterior a la de la factura');
  return {
    proveedor: texto(b.proveedor, 'Proveedor', 1, 80),
    concepto: texto(b.concepto, 'Concepto', 1, 120),
    // Sin dato no se toca: una página abierta con la versión anterior no borra la categoría.
    categoria: b.categoria === undefined ? undefined : opcion(b.categoria, 'Categoría', CATEGORIAS),
    numero: opcional(b.numero, 'Número de factura', 40),
    valor: entero(b.valor, 'Valor', 1, VALOR_MAXIMO),
    fecha: f,
    vence,
    nota: opcional(b.nota, 'Nota', 200),
  };
}

/** Foto como data URL ("data:image/jpeg;base64,…") → bytes. */
function leerFoto(v: unknown) {
  if (v === undefined || v === null || v === '') return null;
  const m = typeof v === 'string' ? /^data:([a-z/]+);base64,([A-Za-z0-9+/=]+)$/.exec(v) : null;
  if (!m || !TIPOS_FOTO.includes(m[1])) throw new ErrorHttp(400, 'La foto debe ser una imagen JPG, PNG o WebP');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > FOTO_MAXIMA) throw new ErrorHttp(400, 'La foto es demasiado pesada');
  return { foto: bytes, fotoTipo: m[1] };
}

/** Datos del pago. En efectivo puede salir del cajón de una caja abierta (cajaId). */
async function leerPago(tx: Tx, b: Record<string, unknown>) {
  const metodoPago = opcion(b.metodo, 'Método de pago', METODOS);
  const cajaId = b.cajaId === undefined || b.cajaId === null || b.cajaId === '' ? null : entero(b.cajaId, 'Caja', 1, 999_999_999);
  if (cajaId && metodoPago !== 'EFECTIVO') throw new ErrorHttp(400, 'Solo un pago en efectivo puede salir del cajón');
  if (cajaId) {
    // Bloqueo compartido: la caja no se puede cerrar a mitad de registrar el pago.
    const abierta = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM "SesionCaja" WHERE id = ${cajaId} AND estado = 'ABIERTA' FOR SHARE`;
    if (!abierta.length) throw new ErrorHttp(409, 'Esa caja ya está cerrada. Elige otra o registra el pago sin caja.');
  }
  return { metodoPago, cajaId };
}

export async function rutasGastos(app: FastifyInstance) {
  app.addHook('preHandler', soloAdmin);

  // Pendientes (todos) y pagados/anulados del rango (por defecto, el mes en curso).
  app.get('/api/gastos', async (req) => {
    const q = req.query as { desde?: string; hasta?: string };
    const hasta = q.hasta ? fecha(q.hasta, 'Hasta') : hoy();
    const desde = q.desde ? fecha(q.desde, 'Desde') : `${hasta.slice(0, 8)}01`;
    const [pendientes, resto] = await Promise.all([
      prisma.gasto.findMany({ where: { estado: 'PENDIENTE' }, orderBy: [{ vence: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], select: sinFoto }),
      prisma.gasto.findMany({ where: { estado: { not: 'PENDIENTE' }, fecha: { gte: desde, lte: hasta } }, orderBy: { id: 'desc' }, select: sinFoto }),
    ]);
    const dia = hoy();
    const enSiete = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() + 7 * 86_400_000));
    // Facturas con fecha en el rango, pagadas o no: lo que costó ese período.
    const porCategoria = new Map<string, { categoria: string; total: number; cantidad: number; porPagar: number }>();
    for (const g of [...resto, ...pendientes]) {
      if (g.estado === 'ANULADO' || g.fecha < desde || g.fecha > hasta) continue;
      const categoria = g.categoria ?? 'Sin categoría';
      const c = porCategoria.get(categoria) ?? { categoria, total: 0, cantidad: 0, porPagar: 0 };
      c.total += g.valor;
      c.cantidad += 1;
      if (g.estado === 'PENDIENTE') c.porPagar += g.valor;
      porCategoria.set(categoria, c);
    }
    return {
      desde,
      hasta,
      categorias: CATEGORIAS,
      porCategoria: [...porCategoria.values()].sort((a, b) => b.total - a.total),
      resumen: {
        pendiente: pendientes.reduce((s, g) => s + g.valor, 0),
        vencidos: pendientes.filter((g) => g.vence && g.vence < dia).length,
        proximos: pendientes.filter((g) => g.vence && g.vence >= dia && g.vence <= enSiete).length,
        pagado: resto.filter((g) => g.estado === 'PAGADO').reduce((s, g) => s + g.valor, 0),
      },
      pendientes,
      gastos: resto,
    };
  });

  // Registrar. Si viene "pago", queda pagado de una vez; si no, pendiente.
  app.post('/api/gastos', { bodyLimit: 5 * 1024 * 1024 }, async (req, reply) => {
    const b = objeto(req.body);
    const datos = datosGasto(b);
    const foto = leerFoto(b.foto);
    const yo = req.usuario!.id;
    const gasto = await prisma.$transaction((tx) => unaVez(tx, req, async () => {
      const pago = b.pago ? await leerPago(tx, objeto(b.pago)) : null;
      return tx.gasto.create({
        data: {
          ...datos,
          ...(foto ?? {}),
          creadoPorId: yo,
          ...(pago ? { ...pago, estado: 'PAGADO', pagadoEn: new Date(), pagadoPorId: yo } : {}),
        },
        select: sinFoto,
      });
    }, (id) => tx.gasto.findUniqueOrThrow({ where: { id }, select: sinFoto })));
    return reply.code(201).send(gasto);
  });

  // Corregir los datos (no el pago). La foto se cambia si viene, se quita con foto: "".
  app.put('/api/gastos/:id', { bodyLimit: 5 * 1024 * 1024 }, async (req) => {
    const id = idDeUrl(req.params);
    const b = objeto(req.body);
    const datos = datosGasto(b);
    const foto = b.foto === undefined ? undefined : leerFoto(b.foto);
    const r = await prisma.gasto.updateMany({
      where: { id, estado: { not: 'ANULADO' } },
      data: { ...datos, ...(foto === undefined ? {} : foto ?? { foto: null, fotoTipo: null }) },
    });
    if (r.count === 0) throw new ErrorHttp(404, 'Gasto no encontrado o anulado');
    return prisma.gasto.findUnique({ where: { id }, select: sinFoto });
  });

  app.post('/api/gastos/:id/pagar', async (req) => {
    const id = idDeUrl(req.params);
    const b = objeto(req.body);
    const yo = req.usuario!.id;
    return prisma.$transaction(async (tx) => {
      const pago = await leerPago(tx, b);
      const r = await tx.gasto.updateMany({
        where: { id, estado: 'PENDIENTE' },
        data: { ...pago, estado: 'PAGADO', pagadoEn: new Date(), pagadoPorId: yo },
      });
      if (r.count === 0) throw new ErrorHttp(409, 'Este gasto ya no está pendiente');
      return tx.gasto.findUnique({ where: { id }, select: sinFoto });
    });
  });

  // Anular: un gasto pagado desde una caja ya cerrada no se anula (ese cuadre ya se hizo).
  app.post('/api/gastos/:id/anular', async (req) => {
    const id = idDeUrl(req.params);
    await prisma.$transaction(async (tx) => {
      const g = await tx.gasto.findUnique({ where: { id }, include: { caja: { select: { estado: true } } } });
      if (!g || g.estado === 'ANULADO') throw new ErrorHttp(404, 'Gasto no encontrado o ya anulado');
      if (g.caja?.estado === 'CERRADA') throw new ErrorHttp(409, 'Se pagó con efectivo de una caja que ya se cerró: no se puede anular');
      await tx.gasto.update({ where: { id }, data: { estado: 'ANULADO' } });
    });
    return { ok: true };
  });

  app.get('/api/gastos/:id/foto', async (req, reply) => {
    const g = await prisma.gasto.findUnique({ where: { id: idDeUrl(req.params) }, select: { foto: true, fotoTipo: true } });
    if (!g?.foto || !g.fotoTipo) throw new ErrorHttp(404, 'Este gasto no tiene foto');
    return reply.header('Content-Type', g.fotoTipo).header('Cache-Control', 'private, max-age=3600').send(Buffer.from(g.foto));
  });
}
