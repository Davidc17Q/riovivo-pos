// "Empezar desde cero": borra lo registrado en las pruebas y deja el POS listo para abrir.
// Se puede repetir durante 48 horas (por si el ensayo ensucia otra vez); después se cierra para siempre.
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { soloAdmin } from '../auth';
import { registrar } from '../eventos';
import { ErrorHttp, objeto } from '../util';

const CLAVE = 'inicioDesdeCero';
const VENTANA_MS = 48 * 60 * 60 * 1000;
const FRASE = 'EMPEZAR DESDE CERO';

// Se conservan Usuario, Producto y Ajuste. Sin CASCADE: si mañana otra tabla depende de estas, falla en vez de borrarla.
const SE_BORRAN = [
  'Venta', 'VentaItem', 'VentaPago', 'MovimientoInventario', 'SesionCaja', 'Cuenta', 'CuentaItem', 'Abono',
  'Comanda', 'ComandaItem', 'PedidoMesa', 'PedidoMesaLinea', 'AliasCarta', 'Gasto', 'GastoLinea', 'Cliente', 'Operacion',
];

async function estado(tx: Prisma.TransactionClient | typeof prisma) {
  const a = await tx.ajuste.findUnique({ where: { clave: CLAVE } });
  const hasta = a ? new Date(new Date(a.valor).getTime() + VENTANA_MS) : null;
  return { disponible: !hasta || hasta > new Date(), hasta };
}

export async function rutasInicio(app: FastifyInstance) {
  app.addHook('preHandler', soloAdmin);

  app.get('/api/inicio', async () => {
    const [e, ventas, cuentas, gastos, clientes] = await Promise.all([
      estado(prisma), prisma.venta.count(), prisma.cuenta.count({ where: { estado: 'ABIERTA' } }), prisma.gasto.count(), prisma.cliente.count(),
    ]);
    return { ...e, frase: FRASE, ventas, cuentas, gastos, clientes };
  });

  app.post('/api/inicio', async (req) => {
    const b = objeto(req.body);
    if (typeof b.frase !== 'string' || b.frase.trim().toUpperCase() !== FRASE) throw new ErrorHttp(400, `Escribe ${FRASE} para confirmar`);
    const usuarioId = req.usuario!.id;
    await prisma.$transaction(async (tx) => {
      // Espera a las ventas en curso y frena las nuevas mientras se borra.
      await tx.$executeRawUnsafe(`LOCK TABLE ${SE_BORRAN.map((t) => `"${t}"`).join(', ')}, "Producto" IN ACCESS EXCLUSIVE MODE`);
      if (!(await estado(tx)).disponible) throw new ErrorHttp(409, 'El POS ya empezó a operar: esta opción quedó cerrada.');
      // Las unidades que se vendieron en las pruebas vuelven, desde el último conteo físico de cada producto.
      await tx.$executeRaw`
        UPDATE "Producto" p SET stock = GREATEST(0, p.stock - m.n)
        FROM (
          SELECT v."productoId", SUM(v.cantidad)::int AS n FROM "MovimientoInventario" v
          WHERE v.tipo IN ('VENTA', 'ANULACION') AND v.id > COALESCE(
            (SELECT MAX(a.id) FROM "MovimientoInventario" a WHERE a."productoId" = v."productoId" AND a.tipo = 'AJUSTE'), 0)
          GROUP BY 1
        ) m
        WHERE p.id = m."productoId" AND p."controlaStock"`;
      await tx.$executeRawUnsafe(`TRUNCATE ${SE_BORRAN.map((t) => `"${t}"`).join(', ')} RESTART IDENTITY`);
      await tx.$executeRaw`
        INSERT INTO "MovimientoInventario" ("productoId", tipo, cantidad, "stockResultante", nota, "usuarioId")
        SELECT id, 'AJUSTE', stock, stock, 'Inventario inicial', ${usuarioId}::int FROM "Producto" WHERE "controlaStock" AND stock > 0 ORDER BY id`;
      // La ventana cuenta desde la primera vez.
      await tx.ajuste.upsert({ where: { clave: CLAVE }, create: { clave: CLAVE, valor: new Date().toISOString() }, update: {} });
    }, { timeout: 60_000 });
    registrar('inicio', { usuarioId });
    return { ok: true };
  });
}
