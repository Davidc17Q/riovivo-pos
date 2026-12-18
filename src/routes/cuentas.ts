// Cuentas abiertas: habitaciones, mesas o clientes que van cargando consumos y pagan una sola vez.
// Al cobrar se crea una venta normal con crearVenta (caja, pagos, inventario y reportes).
// Los abonos son pagos anticipados a la cuenta: al cobrar, solo se cobra el saldo.
import type { FastifyInstance } from 'fastify';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { unaVez } from '../operacion';
import { ErrorHttp, entero, fecha, hoy, idDeUrl, objeto, opcion, texto } from '../util';
import { leerAjustes } from './ajustes';
import { clienteDe, leerCelular } from './clientes';
import { PRECIO_MAXIMO, conDetalle, crearVenta, exigirTope, leerItems, leerPago, leerPrecios } from './ventas';
import { cancelarComandas, crearComandas } from './comandas';

type Tx = Prisma.TransactionClient;

/** Minutos en que quien registró un abono puede eliminarlo sin un administrador. */
export const MINUTOS_PARA_QUITAR = 10;

const conItems = {
  cliente: { select: { nombre: true, celular: true } },
  abiertaPor: { select: { nombre: true } },
  items: {
    orderBy: { id: 'asc' },
    include: { producto: { select: { nombre: true, precio: true, categoria: true, activo: true, seVende: true } } },
  },
  abonos: {
    where: { estado: 'ACTIVO' },
    orderBy: { id: 'asc' },
    select: { id: true, creadoEn: true, monto: true, metodo: true, nota: true, productoId: true, usuarioId: true, producto: { select: { nombre: true } }, usuario: { select: { nombre: true } } },
  },
} as const;

type CuentaDb = Prisma.CuentaGetPayload<{ include: typeof conItems }>;

/** Total al precio vigente, o al cambiado a mano para esta cuenta (es el que se cobrará). */
function conTotal(c: CuentaDb) {
  const total = c.items.reduce((s, i) => s + (i.precio ?? i.producto.precio) * i.cantidad, 0);
  const unidades = c.items.reduce((s, i) => s + i.cantidad, 0);
  const abonado = c.abonos.reduce((s, a) => s + a.monto, 0);
  // Saldo negativo = la persona abonó más de lo que lleva consumido.
  return { ...c, total, unidades, abonado, saldo: total - abonado };
}

/** Bloquea la cuenta (espera a quien la esté cobrando) y exige que siga abierta. */
async function cuentaAbierta(tx: Tx, id: number) {
  await tx.$queryRaw`SELECT id FROM "Cuenta" WHERE id = ${id} FOR UPDATE`;
  const c = await tx.cuenta.findUnique({ where: { id } });
  if (!c) throw new ErrorHttp(404, 'Cuenta no encontrada');
  if (c.estado !== 'ABIERTA') throw new ErrorHttp(409, c.estado === 'COBRADA' ? 'Esta cuenta ya se cobró' : 'Esta cuenta está cancelada');
  return c;
}

/** Precio para guardar en la cuenta: undefined no lo toca; null es el del catálogo. */
async function precioEspecial(p: { precio: number }, precio: number | null | undefined, rol: string) {
  if (precio === undefined || precio === null) return precio;
  await exigirTope(rol, p.precio - precio, p.precio);
  return precio === p.precio ? null : precio;
}

/**
 * Suma productos a la cuenta. Valida que se vendan y que, si llevan inventario, alcance hoy.
 * Lo que va a cocina o bar sale de una vez como comanda con el nombre de la cuenta.
 */
export async function cargar(tx: Tx, cuenta: { id: number; nombre: string }, usuarioId: number, cantidades: Map<number, number>, precios = new Map<number, number>(), rol = 'VENDEDOR') {
  const cuentaId = cuenta.id;
  const ids = [...cantidades.keys()];
  const productos = await tx.producto.findMany({ where: { id: { in: ids } } });
  const actuales = await tx.cuentaItem.findMany({ where: { cuentaId, productoId: { in: ids } } });
  for (const id of ids) {
    const p = productos.find((x) => x.id === id);
    if (!p || !p.activo || !p.seVende) throw new ErrorHttp(400, 'Hay un producto que ya no está disponible');
    const nueva = (actuales.find((a) => a.productoId === id)?.cantidad ?? 0) + cantidades.get(id)!;
    if (nueva > 9999) throw new ErrorHttp(400, 'Cantidad demasiado alta');
    if (p.controlaStock && nueva > p.stock) throw new ErrorHttp(409, `Solo quedan ${p.stock} de "${p.nombre}"`);
    const precio = await precioEspecial(p, precios.get(id), rol);
    await tx.cuentaItem.upsert({
      where: { cuentaId_productoId: { cuentaId, productoId: id } },
      create: { cuentaId, productoId: id, cantidad: nueva, precio },
      update: { cantidad: nueva, precio },
    });
  }
  await crearComandas(tx, { usuarioId, referencia: cuenta.nombre, cuentaId, cantidades });
}

/** Cuenta abierta con ese nombre (sin importar mayúsculas), o una nueva. Bloquea por nombre. */
export async function cuentaAbiertaONueva(tx: Tx, nombre: string, usuarioId: number) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(lower(${nombre})))`;
  const existente = await tx.cuenta.findFirst({ where: { estado: 'ABIERTA', nombre: { equals: nombre, mode: 'insensitive' } } });
  return existente ?? tx.cuenta.create({ data: { nombre, abiertaPorId: usuarioId } });
}

const nombreDe = (v: unknown) => texto(typeof v === 'string' ? v.trim() : v, 'Nombre de la cuenta', 1, 60);

/** Día y nota de una reserva (hora, personas…). El día no puede haber pasado. */
function leerReserva(v: unknown) {
  const r = objeto(v);
  const dia = fecha(r.dia, 'Día de la reserva');
  if (dia < hoy()) throw new ErrorHttp(400, 'El día de la reserva ya pasó');
  const nota = typeof r.nota === 'string' && r.nota.trim() ? texto(r.nota.trim(), 'Nota de la reserva', 1, 160) : null;
  return { reservaDia: new Date(`${dia}T00:00:00Z`), reservaNota: nota };
}

/** Bloquea la cuenta y exige que sea una reserva que todavía espera a la persona. */
async function reservaEnEspera(tx: Tx, id: number) {
  const c = await cuentaAbierta(tx, id);
  if (!c.reservaDia) throw new ErrorHttp(409, 'Esta cuenta no es una reserva');
  if (c.llegadaEn) throw new ErrorHttp(409, 'La persona ya llegó: la reserva ya es una cuenta abierta');
  return c;
}

export async function rutasCuentas(app: FastifyInstance) {
  // Cuentas abiertas y reservas: las ve todo el equipo (cualquiera puede cargar o cobrar).
  app.get('/api/cuentas', async () => {
    const cuentas = await prisma.cuenta.findMany({ where: { estado: 'ABIERTA' }, orderBy: [{ reservaDia: { sort: 'asc', nulls: 'first' } }, { abiertaEn: 'asc' }], include: conItems });
    return cuentas.map(conTotal);
  });

  app.get('/api/cuentas/:id', async (req) => {
    const c = await prisma.cuenta.findUnique({ where: { id: idDeUrl(req.params) }, include: conItems });
    if (!c) throw new ErrorHttp(404, 'Cuenta no encontrada');
    return conTotal(c);
  });

  // Abrir una cuenta, opcionalmente con sus primeros consumos.
  app.post('/api/cuentas', async (req, reply) => {
    const b = objeto(req.body);
    const nombre = nombreDe(b.nombre);
    const celular = leerCelular(b.celular);
    const cantidades = b.items === undefined ? null : leerItems(b.items);
    const reserva = b.reserva === undefined || b.reserva === null ? {} : leerReserva(b.reserva);
    const usuarioId = req.usuario!.id;
    const cuenta = await prisma.$transaction((tx) => unaVez(tx, req, async () => {
      // Un bloqueo por nombre evita abrir dos cuentas "Cabaña 3" a la vez.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(lower(${nombre})))`;
      const repetida = await tx.cuenta.findFirst({ where: { estado: 'ABIERTA', nombre: { equals: nombre, mode: 'insensitive' } } });
      if (repetida) throw new ErrorHttp(409, `Ya hay una cuenta abierta llamada "${repetida.nombre}"`);
      const c = await tx.cuenta.create({ data: { nombre, abiertaPorId: usuarioId, clienteId: await clienteDe(tx, celular, nombre), ...reserva } });
      if (cantidades) await cargar(tx, c, usuarioId, cantidades, leerPrecios(b.items), req.usuario!.rol);
      return tx.cuenta.findUniqueOrThrow({ where: { id: c.id }, include: conItems });
    }, (id) => tx.cuenta.findUniqueOrThrow({ where: { id }, include: conItems })));
    return reply.code(201).send(conTotal(cuenta));
  });

  // Cambiar el día o la nota de una reserva que todavía no llega.
  app.put('/api/cuentas/:id/reserva', async (req) => {
    const id = idDeUrl(req.params);
    const datos = leerReserva(req.body);
    const cuenta = await prisma.$transaction(async (tx) => {
      await reservaEnEspera(tx, id);
      return tx.cuenta.update({ where: { id }, data: datos, include: conItems });
    });
    return conTotal(cuenta);
  });

  // Llegó la persona: la reserva pasa a ser una cuenta abierta normal.
  app.post('/api/cuentas/:id/llegada', async (req) => {
    const id = idDeUrl(req.params);
    const cuenta = await prisma.$transaction(async (tx) => {
      await reservaEnEspera(tx, id);
      return tx.cuenta.update({ where: { id }, data: { llegadaEn: new Date() }, include: conItems });
    });
    return conTotal(cuenta);
  });

  // Anotar, corregir o quitar el celular de la persona.
  app.put('/api/cuentas/:id/cliente', async (req) => {
    const id = idDeUrl(req.params);
    const celular = leerCelular(objeto(req.body).celular);
    const cuenta = await prisma.$transaction(async (tx) => {
      const c = await cuentaAbierta(tx, id);
      return tx.cuenta.update({ where: { id }, data: { clienteId: await clienteDe(tx, celular, c.nombre) }, include: conItems });
    });
    return conTotal(cuenta);
  });

  // Cargar consumos a una cuenta abierta.
  app.post('/api/cuentas/:id/items', async (req) => {
    const id = idDeUrl(req.params);
    const { items } = objeto(req.body);
    const cantidades = leerItems(items);
    const precios = leerPrecios(items);
    const usuarioId = req.usuario!.id;
    const cuenta = await prisma.$transaction((tx) => {
      const releer = () => tx.cuenta.findUniqueOrThrow({ where: { id }, include: conItems });
      return unaVez(tx, req, async () => {
        await cargar(tx, await cuentaAbierta(tx, id), usuarioId, cantidades, precios, req.usuario!.rol);
        return releer();
      }, releer);
    });
    return conTotal(cuenta);
  });

  // Corregir la cantidad de un producto (0 lo quita) o su precio en esta cuenta (null = el normal).
  app.put('/api/cuentas/:id/items/:productoId', async (req) => {
    const id = idDeUrl(req.params);
    const productoId = entero(Number((req.params as { productoId?: string }).productoId), 'Producto', 1, 999_999_999);
    const b = objeto(req.body);
    const pedida = b.cantidad === undefined && b.precio !== undefined ? undefined : entero(b.cantidad, 'Cantidad', 0, 9999);
    const precioNuevo = b.precio === undefined || b.precio === null ? b.precio : entero(b.precio, 'Precio', 0, PRECIO_MAXIMO);
    const usuarioId = req.usuario!.id;
    const cuenta = await prisma.$transaction(async (tx) => {
      const c = await cuentaAbierta(tx, id);
      const antes = (await tx.cuentaItem.findUnique({ where: { cuentaId_productoId: { cuentaId: id, productoId } } }))?.cantidad ?? 0;
      const cantidad = pedida ?? antes;
      if (pedida === 0) {
        await tx.cuentaItem.deleteMany({ where: { cuentaId: id, productoId } });
      } else {
        const p = await tx.producto.findUnique({ where: { id: productoId } });
        if (!p) throw new ErrorHttp(404, 'Producto no encontrado');
        if (p.controlaStock && cantidad > antes && cantidad > p.stock) throw new ErrorHttp(409, `Solo quedan ${p.stock} de "${p.nombre}"`);
        const r = await tx.cuentaItem.updateMany({ where: { cuentaId: id, productoId }, data: { cantidad, precio: await precioEspecial(p, precioNuevo, req.usuario!.rol) } });
        if (r.count === 0) throw new ErrorHttp(404, 'Ese producto no está en la cuenta');
        // Si se pidió más, solo lo nuevo va a cocina; bajar la cantidad no genera comanda.
        if (cantidad > antes) await crearComandas(tx, { usuarioId, referencia: c.nombre, cuentaId: id, cantidades: new Map([[productoId, cantidad - antes]]) });
      }
      return tx.cuenta.findUniqueOrThrow({ where: { id }, include: conItems });
    });
    return conTotal(cuenta);
  });

  // Cobrar: se crea la venta con los consumos de la cuenta (no con lo que mande el navegador).
  app.post('/api/cuentas/:id/cobrar', async (req, reply) => {
    const id = idDeUrl(req.params);
    const b = objeto(req.body);
    const pago = leerPago(b);
    const celular = leerCelular(b.celular);
    const usuarioId = req.usuario!.id;
    const venta = await prisma.$transaction((tx) => unaVez(tx, req, async () => {
      const c = await cuentaAbierta(tx, id);
      const items = await tx.cuentaItem.findMany({ where: { cuentaId: id } });
      if (items.length === 0) throw new ErrorHttp(400, 'La cuenta no tiene consumos para cobrar');
      const abonos = await tx.abono.aggregate({ where: { cuentaId: id, estado: 'ACTIVO' }, _sum: { monto: true } });
      const v = await crearVenta(tx, usuarioId, new Map(items.map((i) => [i.productoId, i.cantidad])), pago, c.nombre, req.usuario!.rol, abonos._sum.monto ?? 0,
        celular ? await clienteDe(tx, celular, c.nombre) : c.clienteId,
        new Map(items.flatMap((i) => (i.precio === null ? [] : [[i.productoId, i.precio] as const]))), true);
      await tx.cuenta.update({ where: { id }, data: { estado: 'COBRADA', cerradaEn: new Date(), ventaId: v.id } });
      return v;
    }, (ventaId) => tx.venta.findUniqueOrThrow({ where: { id: ventaId }, include: conDetalle })));
    return reply.code(201).send(venta);
  });

  // ---------- Abonos ----------
  // Solo quien tiene el permiso (Administración → Usuarios) o un administrador.
  app.post('/api/cuentas/:id/abonos', async (req, reply) => {
    const id = idDeUrl(req.params);
    const yo = req.usuario!;
    if (!yo.puedeAbonar) throw new ErrorHttp(403, 'Tu usuario no tiene permiso para registrar abonos');
    const b = objeto(req.body);
    const monto = entero(b.monto, 'Valor del abono', 1, 100_000_000);
    const metodo = opcion(b.metodo, 'Método de pago', ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'] as const);
    const nota = typeof b.nota === 'string' && b.nota.trim() ? texto(b.nota.trim(), 'Nota', 1, 120) : null;
    const productoId = b.productoId === undefined || b.productoId === null ? null : entero(b.productoId, 'Consumo', 1, 999_999_999);
    const { metodosPago } = await leerAjustes();
    if (!(metodosPago as string[]).includes(metodo)) throw new ErrorHttp(400, 'Ese método de pago no está habilitado en este negocio');
    const abono = await prisma.$transaction((tx) => unaVez(tx, req, async () => {
      await cuentaAbierta(tx, id);
      if (productoId && !(await tx.cuentaItem.findUnique({ where: { cuentaId_productoId: { cuentaId: id, productoId } } }))) {
        throw new ErrorHttp(409, 'Ese consumo ya no está en la cuenta');
      }
      // El abono entra a la caja abierta de quien lo registra. En efectivo es obligatoria:
      // la plata va a un cajón y ese cajón tiene que cuadrar.
      const cajas = await tx.$queryRaw<{ id: number }[]>`
        SELECT id FROM "SesionCaja" WHERE "usuarioId" = ${yo.id} AND estado = 'ABIERTA' FOR SHARE`;
      const cajaId = cajas[0]?.id ?? null;
      if (metodo === 'EFECTIVO' && !cajaId) throw new ErrorHttp(409, 'Para recibir un abono en efectivo, abre primero tu caja.');
      return tx.abono.create({ data: { cuentaId: id, usuarioId: yo.id, cajaId, monto, metodo, nota, productoId } });
    }, (abonoId) => tx.abono.findUniqueOrThrow({ where: { id: abonoId } })));
    return reply.code(201).send(abono);
  });

  // Eliminar un abono (registrado por error, o se devolvió el dinero). No se borra: queda ANULADO
  // con quién y cuándo, y deja de contar en la cuenta y en la caja. Quien lo registró puede
  // quitarlo en los primeros minutos, mientras su caja siga abierta; después, solo un administrador.
  app.post('/api/abonos/:id/anular', async (req) => {
    const id = idDeUrl(req.params);
    const yo = req.usuario!;
    await prisma.$transaction(async (tx) => {
      const a = await tx.abono.findUnique({ where: { id }, include: { caja: { select: { estado: true } } } });
      if (!a || a.estado !== 'ACTIVO') throw new ErrorHttp(404, 'Abono no encontrado o ya eliminado');
      await cuentaAbierta(tx, a.cuentaId);
      if (yo.rol !== 'ADMIN') {
        if (a.usuarioId !== yo.id) throw new ErrorHttp(403, 'Solo quien registró el abono o un administrador puede eliminarlo');
        if (Date.now() - a.creadoEn.getTime() > MINUTOS_PARA_QUITAR * 60_000) {
          throw new ErrorHttp(403, `Pasaron más de ${MINUTOS_PARA_QUITAR} minutos desde que lo registraste. Pídele a un administrador que lo elimine.`);
        }
        if (a.caja?.estado === 'CERRADA') throw new ErrorHttp(409, 'Tu caja ya se cerró con este abono. Pídele a un administrador que lo elimine.');
      }
      await tx.abono.update({ where: { id }, data: { estado: 'ANULADO', anuladoEn: new Date(), anuladoPorId: yo.id } });
    });
    return { ok: true };
  });

  // Cancelar: una cuenta vacía la cancela cualquiera; con consumos, solo un administrador.
  app.post('/api/cuentas/:id/cancelar', async (req) => {
    const id = idDeUrl(req.params);
    const yo = req.usuario!;
    await prisma.$transaction(async (tx) => {
      await cuentaAbierta(tx, id);
      if (await tx.abono.count({ where: { cuentaId: id, estado: 'ACTIVO' } })) {
        throw new ErrorHttp(409, 'Esta cuenta tiene abonos. Elimínalos (y devuelve el dinero) antes de cancelarla.');
      }
      const n = await tx.cuentaItem.count({ where: { cuentaId: id } });
      if (n > 0 && yo.rol !== 'ADMIN') throw new ErrorHttp(403, 'Solo un administrador puede cancelar una cuenta con consumos');
      await tx.cuenta.update({ where: { id }, data: { estado: 'CANCELADA', cerradaEn: new Date() } });
      await cancelarComandas(tx, { cuentaId: id });
    });
    return { ok: true };
  });
}
