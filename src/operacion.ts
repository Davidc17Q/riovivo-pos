// Registro único: si el internet se cae después de guardar, el navegador reintenta con la misma
// clave (encabezado X-Operacion) y recibe lo que ya quedó registrado, en vez de crearlo otra vez.
import type { FastifyRequest } from 'fastify';
import type { Prisma } from '@prisma/client';

export async function unaVez<T extends { id: number }>(
  tx: Prisma.TransactionClient,
  req: FastifyRequest,
  crear: () => Promise<T>,
  releer: (id: number) => Promise<T>,
): Promise<T & { repetida?: true }> {
  const cruda = req.headers['x-operacion'];
  if (typeof cruda !== 'string' || !/^[\w-]{16,64}$/.test(cruda)) return crear();
  const clave = `${req.usuario!.id}:${cruda}`;
  // Dos envíos a la vez: el segundo espera aquí hasta que el primero termine.
  const nueva = await tx.$executeRaw`INSERT INTO "Operacion" (clave) VALUES (${clave}) ON CONFLICT DO NOTHING`;
  if (!nueva) {
    const { refId } = await tx.operacion.findUniqueOrThrow({ where: { clave } });
    return { ...(await releer(refId!)), repetida: true };
  }
  // Si algo falla se deshace todo, también la clave: se puede volver a intentar.
  const creada = await crear();
  await tx.operacion.update({ where: { clave }, data: { refId: creada.id } });
  return creada;
}
