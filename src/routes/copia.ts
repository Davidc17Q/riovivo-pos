// Copia completa del POS en un archivo, para guardarla fuera de Railway.
// Una línea JSON por fila, comprimida. Se restaura con `npm run copia:restaurar` (prisma/restaurar-copia.ts).
import type { FastifyInstance } from 'fastify';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { soloAdmin } from '../auth';
import { registrar } from '../eventos';
import { hoy } from '../util';

// No van: control interno de migraciones claves temporales de reintento y la bitácora técnica.
const SIN_COPIAR = ['_prisma_migrations', 'Operacion', 'Evento'];

async function* lineas(tx: Prisma.TransactionClient) {
  yield `${JSON.stringify({ copia: 'riovivo-pos', version: 1, creada: new Date().toISOString() })}\n`;
  const tablas = await tx.$queryRaw<{ t: string }[]>`
    SELECT tablename::text AS t FROM pg_tables WHERE schemaname = current_schema() ORDER BY 1`;
  const filas: Record<string, number> = {};
  for (const { t } of tablas.filter((x) => !SIN_COPIAR.includes(x.t))) {
    filas[t] = 0;
    // Por tandas: las fotos de las facturas no caben todas en memoria.
    await tx.$executeRawUnsafe(`DECLARE copia NO SCROLL CURSOR FOR SELECT row_to_json(x)::text AS f FROM "${t}" x`);
    for (;;) {
      const tanda = await tx.$queryRawUnsafe<{ f: string }[]>(`FETCH ${t === 'Gasto' ? 5 : 500} FROM copia`);
      if (!tanda.length) break;
      filas[t] += tanda.length;
      for (let { f } of tanda) {
        // Las contraseñas no salen del servidor, ni cifradas: al restaurar se asignan de nuevo.
        if (t === 'Usuario') f = JSON.stringify({ ...JSON.parse(f), claveHash: '!' });
        yield `{"t":${JSON.stringify(t)},"f":${f}}\n`;
      }
    }
    await tx.$executeRawUnsafe('CLOSE copia');
  }
  // Última línea: si falta, el archivo quedó incompleto.
  yield `${JSON.stringify({ fin: true, filas })}\n`;
}

export async function rutasCopia(app: FastifyInstance) {
  let enCurso = false;
  app.get('/api/copia', { preHandler: soloAdmin }, async (req, reply) => {
    if (enCurso) return reply.code(429).send({ error: 'Ya se está descargando una copia. Espera a que termine.' });
    enCurso = true;
    const gzip = createGzip();
    // Todas las tablas como estaban en un mismo instante, aunque sigan vendiendo mientras se descarga.
    prisma
      .$transaction((tx) => pipeline(Readable.from(lineas(tx)), gzip), {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 10 * 60 * 1000,
      })
      .then(() => registrar('copia', { usuarioId: req.usuario!.id }))
      .catch((err) => { app.log.error(err); gzip.destroy(err); })
      .finally(() => { enCurso = false; });
    return reply
      .header('Content-Type', 'application/gzip')
      .header('Content-Disposition', `attachment; filename="riovivo-copia-${hoy()}.json.gz"`)
      .header('Cache-Control', 'no-store')
      .send(gzip);
  });
}
