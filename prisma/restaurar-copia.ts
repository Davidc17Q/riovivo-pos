// Restaura una copia descargada en Administración → Ajustes.
// Uso: npm run copia:restaurar -- C:/ruta/riovivo-copia-2026-12-17.json.gz
// Escribe en la base de DATABASE_URL, que debe tener las tablas creadas (npm run db:deploy) y ninguna venta.
import { createReadStream } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { createGunzip } from 'node:zlib';
import { Prisma, PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
type Fila = Record<string, unknown>;

async function* leer(archivo: string): AsyncGenerator<Record<string, any>> {
  const gz = createGunzip();
  createReadStream(archivo).on('error', (e) => gz.destroy(e)).pipe(gz);
  for await (const l of createInterface({ input: gz, crlfDelay: Infinity })) if (l) yield JSON.parse(l);
}

/** Recorre todo el archivo antes de tocar la base: completo y con las filas que dice tener. */
async function revisar(archivo: string) {
  let cabeza: Record<string, any> | undefined;
  let fin: Record<string, number> | undefined;
  const contadas: Record<string, number> = {};
  for await (const l of leer(archivo)) {
    cabeza ??= l;
    if (l.t) contadas[l.t] = (contadas[l.t] ?? 0) + 1;
    if (l.fin) fin = l.filas;
  }
  if (cabeza?.copia !== 'riovivo-pos' || cabeza.version !== 1) throw new Error('Ese archivo no es una copia del POS.');
  if (!fin) throw new Error('La copia está incompleta (se cortó la descarga). Usa otra.');
  for (const [t, n] of Object.entries(fin)) if ((contadas[t] ?? 0) !== n) throw new Error(`La copia está dañada en ${t}.`);
  return { creada: cabeza.creada as string, filas: fin };
}

async function main() {
  const archivo = process.argv[2];
  if (!archivo) throw new Error('Falta el archivo: npm run copia:restaurar -- C:/ruta/riovivo-copia-….json.gz');
  const { creada, filas } = await revisar(archivo).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') throw new Error(`No existe el archivo ${archivo}`);
    if (e.code?.startsWith('Z_')) throw new Error('La copia está incompleta o dañada. Usa otra.');
    throw e;
  });
  console.log(`Copia del ${new Date(creada).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`);
  console.log(`Destino: ${new URL(process.env.DATABASE_URL ?? '').host}`);
  const temporal = randomBytes(9).toString('base64url');
  const claveHash = await bcrypt.hash(temporal, 10);

  await prisma.$transaction(async (tx) => {
    const cols = await tx.$queryRaw<{ t: string; c: string }[]>`
      SELECT table_name::text AS t, column_name::text AS c FROM information_schema.columns WHERE table_schema = current_schema()`;
    const columnas = new Map<string, Set<string>>();
    for (const { t, c } of cols) columnas.set(t, (columnas.get(t) ?? new Set()).add(c));
    const tablas = Object.keys(filas);
    for (const t of tablas) if (!columnas.has(t)) throw new Error(`La base no tiene la tabla ${t}. Corre primero: npm run db:deploy`);
    if (await tx.venta.count()) throw new Error('Esa base ya tiene ventas. Para no borrar nada, restaura en una base nueva.');

    // Lo que dejan las migraciones y los datos iniciales se reemplaza por lo de la copia.
    await tx.$executeRawUnsafe(`TRUNCATE ${tablas.map((t) => `"${t}"`).join(', ')}, "Operacion" RESTART IDENTITY CASCADE`);

    // Primero las tablas de las que dependen las demás.
    const refs = await tx.$queryRaw<{ hija: string; madre: string }[]>`
      SELECT h.relname::text AS hija, m.relname::text AS madre
      FROM pg_constraint k JOIN pg_class h ON h.oid = k.conrelid JOIN pg_class m ON m.oid = k.confrelid
      WHERE k.contype = 'f' AND k.connamespace = current_schema()::regnamespace AND h.oid <> m.oid`;
    const orden: string[] = [];
    while (orden.length < tablas.length) {
      const listas = tablas.filter((t) => !orden.includes(t)
        && refs.every((r) => r.hija !== t || !tablas.includes(r.madre) || orden.includes(r.madre)));
      if (!listas.length) throw new Error('Las tablas dependen unas de otras en círculo.');
      orden.push(...listas);
    }

    const meter = async (t: string, lote: Fila[]) => {
      if (!lote.length) return;
      const faltan = Object.keys(lote[0]).filter((c) => !columnas.get(t)!.has(c));
      if (faltan.length) throw new Error(`La base no tiene ${t}.${faltan[0]}. Corre primero: npm run db:deploy`);
      const lista = Object.keys(lote[0]).map((c) => `"${c}"`).join(', ');
      await tx.$executeRawUnsafe(
        `INSERT INTO "${t}" (${lista}) SELECT ${lista} FROM json_populate_recordset(NULL::"${t}", $1::json)`, JSON.stringify(lote));
    };
    for (const t of orden) {
      if (!filas[t]) continue;
      let lote: Fila[] = [];
      for await (const l of leer(archivo)) {
        if (l.t !== t) continue;
        lote.push(l.f);
        if (lote.length >= (t === 'Gasto' ? 5 : 500)) { await meter(t, lote); lote = []; }
      }
      await meter(t, lote);
      // Los números siguen donde iban (la próxima venta no repite el N.º).
      if (columnas.get(t)!.has('id')) {
        await tx.$executeRawUnsafe(`SELECT setval(pg_get_serial_sequence('"${t}"', 'id'), (SELECT MAX(id) FROM "${t}"))`);
      }
    }
    for (const t of orden) {
      const [{ n }] = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT COUNT(*) AS n FROM "${t}"`);
      if (Number(n) !== filas[t]) throw new Error(`En ${t} quedaron ${n} filas de ${filas[t]}.`);
    }
    const admin = await tx.usuario.findFirst({ where: { rol: 'ADMIN', activo: true }, orderBy: { id: 'asc' } });
    if (!admin) throw new Error('La copia no tiene un administrador activo.');
    await tx.usuario.update({ where: { id: admin.id }, data: { claveHash } });
    console.log(`Restauradas ${Object.values(filas).reduce((a, b) => a + b, 0)} filas (${filas.Venta ?? 0} ventas).`);
    console.log(`Entra con "${admin.usuario}" y la contraseña temporal ${temporal}`);
    console.log('Cámbiala en Usuarios y asigna una nueva a cada persona.');
  }, { timeout: 30 * 60 * 1000, isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

main()
  .catch((e) => { console.error(`No se restauró nada: ${e.message}`); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
