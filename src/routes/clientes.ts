// Clientes: se reconocen por el celular (el nombre solo se repite o se escribe distinto).
// Recepción lo anota al vender; la administración ve cuánto compra cada persona.
import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { soloAdmin } from '../auth';
import { csv } from '../csv';
import { ErrorHttp, ZONA, idDeUrl, objeto, rangoReporte, texto, type Rango } from '../util';

type Tx = Prisma.TransactionClient;

/** Celular con indicativo y solo dígitos ("300 123 4567" → "573001234567"), o null si viene vacío. */
export function leerCelular(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const crudo = typeof v === 'string' ? v.trim() : '';
  if (typeof v === 'string' && !crudo) return null;
  const d = crudo.replace(/\D/g, '');
  if (/^[+\d\s().-]{1,30}$/.test(crudo)) {
    if (/^3\d{9}$/.test(d)) return `57${d}`;
    if (/^573\d{9}$/.test(d)) return d;
    // Otro país: con su indicativo (+1 305…).
    if (crudo.startsWith('+') && !d.startsWith('57') && /^[1-9]\d{7,14}$/.test(d)) return d;
  }
  throw new ErrorHttp(400, 'Celular: escribe los 10 dígitos (ej. 300 123 4567). Si es de otro país, empieza con + y el indicativo.');
}

/** Cliente con ese celular; lo crea si es la primera vez. El nombre ya guardado no se pisa. */
export async function clienteDe(tx: Tx, celular: string | null, nombre: string | null): Promise<number | null> {
  if (!celular) return null;
  const filas = await tx.$queryRaw<{ id: number }[]>`
    INSERT INTO "Cliente" (celular, nombre) VALUES (${celular}, ${nombre})
    ON CONFLICT (celular) DO UPDATE SET nombre = COALESCE("Cliente".nombre, EXCLUDED.nombre)
    RETURNING id`;
  return filas[0].id;
}

export async function rutasClientes(app: FastifyInstance) {
  // ¿Ya vino antes? Por POST para que el número no quede en los registros de direcciones del servidor.
  app.post('/api/clientes/buscar', async (req) => {
    const celular = leerCelular(objeto(req.body).celular);
    const c = celular ? await prisma.cliente.findUnique({ where: { celular }, select: { id: true, nombre: true } }) : null;
    if (!c) return { cliente: null };
    return { cliente: { nombre: c.nombre, compras: await prisma.venta.count({ where: { clienteId: c.id, estado: 'ACTIVA' } }) } };
  });

  // Ventas por persona en un período.
  app.get('/api/clientes', { preHandler: soloAdmin }, async (req) => ventasPorCliente(rangoReporte(req.query)));

  app.get('/api/clientes/exportar', { preHandler: soloAdmin }, async (req, reply) => {
    const rango = rangoReporte(req.query);
    const r = await ventasPorCliente(rango);
    return reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="riovivo-clientes-${rango.desde}_a_${rango.hasta}.csv"`)
      .header('Cache-Control', 'no-store')
      .send(csv([
        ['Cliente', 'Celular', 'Visitas', 'Compras', 'Promedio por visita', 'Última compra', 'Total'],
        ...r.clientes.map((c) => [c.nombre, celularLegible(c.celular), c.visitas, c.compras, Math.round(c.total / c.visitas), c.ultima, c.total]),
        ['Ventas sin nombre ni celular', '', '', r.sinDatos.compras, '', '', r.sinDatos.total],
      ]));
  });

  // Historial: todas las compras de esa persona (por cliente, o por nombre si no dejó celular).
  app.get('/api/clientes/historial', { preHandler: soloAdmin }, async (req) => {
    const q = req.query as { id?: string; nombre?: string };
    const filtro = q.id
      ? Prisma.sql`v."clienteId" = ${idDeUrl({ id: q.id })}`
      : Prisma.sql`v."clienteId" IS NULL AND ${CLAVE_NOMBRE} = ${claveNombre(texto(q.nombre, 'Nombre', 1, 60))}`;
    const ventas = await prisma.$queryRaw<{ id: number; creadaEn: Date; total: number; productos: string }[]>`
      SELECT v.id, v."creadaEn", v.total, string_agg(i.cantidad || ' × ' || i.nombre, ', ' ORDER BY i.id) AS productos
      FROM "Venta" v JOIN "VentaItem" i ON i."ventaId" = v.id
      WHERE v.estado = 'ACTIVA' AND ${filtro}
      GROUP BY v.id ORDER BY v.id DESC LIMIT 100`;
    return { ventas };
  });

  app.put('/api/clientes/:id', { preHandler: soloAdmin }, async (req) => {
    const nombre = texto(objeto(req.body).nombre, 'Nombre', 1, 60);
    const r = await prisma.cliente.updateMany({ where: { id: idDeUrl(req.params) }, data: { nombre } });
    if (r.count === 0) throw new ErrorHttp(404, 'Cliente no encontrado');
    return { ok: true };
  });

  // Si la persona pide que borren su número. Sus ventas quedan (son contabilidad), sin celular.
  app.delete('/api/clientes/:id', { preHandler: soloAdmin }, async (req) => {
    const r = await prisma.cliente.deleteMany({ where: { id: idDeUrl(req.params) } });
    if (r.count === 0) throw new ErrorHttp(404, 'Cliente no encontrado');
    return { ok: true };
  });
}

// Sin celular se agrupa por el nombre escrito, sin importar mayúsculas, tildes ni espacios.
const CLAVE_NOMBRE = Prisma.sql`translate(lower(btrim(regexp_replace(v.referencia, '\\s+', ' ', 'g'))), 'áéíóúü', 'aeiouu')`;
const claveNombre = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase().replace(/[áéíóúü]/g, (c) => 'aeiouu'['áéíóúü'.indexOf(c)]);

const celularLegible = (c: string | null) =>
  !c ? null : /^573\d{9}$/.test(c) ? `${c.slice(2, 5)} ${c.slice(5, 8)} ${c.slice(8)}` : `(+) ${c}`;

async function ventasPorCliente({ desde, hasta, inicio, fin }: Rango) {
  type Fila = { id: number | null; nombre: string | null; celular: string | null; clave: string | null; compras: bigint; visitas: bigint; total: bigint; ultima: string };
  const filas = await prisma.$queryRaw<Fila[]>`
    SELECT s.id, s.celular, s.clave, (array_agg(s.nombre ORDER BY s.venta DESC))[1] AS nombre,
           COUNT(*) AS compras, COUNT(DISTINCT s.dia) AS visitas, SUM(s.total) AS total, MAX(s.dia) AS ultima
    FROM (
      SELECT c.id, c.celular, v.id AS venta, v.total, COALESCE(c.nombre, v.referencia) AS nombre,
             CASE WHEN c.id IS NULL THEN ${CLAVE_NOMBRE} END AS clave,
             to_char(v."creadaEn" AT TIME ZONE ${ZONA}, 'YYYY-MM-DD') AS dia
      FROM "Venta" v LEFT JOIN "Cliente" c ON c.id = v."clienteId"
      WHERE v.estado = 'ACTIVA' AND v."creadaEn" >= ${inicio} AND v."creadaEn" < ${fin}
    ) s
    GROUP BY s.id, s.celular, s.clave ORDER BY total DESC, nombre`;
  const todas = filas.map(({ clave, ...f }) => ({
    ...f, anonima: f.id === null && !clave, compras: Number(f.compras), visitas: Number(f.visitas), total: Number(f.total),
  }));
  const sin = todas.find((f) => f.anonima);
  return {
    desde, hasta,
    clientes: todas.filter((f) => !f.anonima).map(({ anonima: _, ...f }) => f),
    sinDatos: { compras: sin?.compras ?? 0, total: sin?.total ?? 0 },
  };
}
