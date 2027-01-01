// Copia completa de la base de .env en un archivo .sql.gz. Uso: npm run copia -- [carpeta]
import { createWriteStream } from 'node:fs';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { iniciarCliente, leerConexion } from './lib/base-de-datos.mjs';

async function copiar(carpeta) {
  const conexion = leerConexion();
  await mkdir(carpeta, { recursive: true });
  const fecha = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const archivo = join(carpeta, `${conexion.database}-${fecha}.sql.gz`);
  const parcial = `${archivo}.parcial`;

  const { proceso, terminado } = await iniciarCliente(process.env.DB_DUMP_BIN || 'mysqldump', conexion, [
    // Una sola instantánea, sin detener las escrituras de la aplicación.
    '--single-transaction',
    '--skip-lock-tables',
    '--routines',
    '--triggers',
    '--default-character-set=utf8mb4',
    '--hex-blob',
    conexion.database,
  ]);
  let final = '';
  const vigilarFinal = new Transform({
    transform(bloque, _codificacion, listo) {
      final = (final + bloque.toString('latin1')).slice(-200);
      listo(null, bloque);
    },
  });
  try {
    await Promise.all([
      pipeline(proceso.stdout, vigilarFinal, createGzip(), createWriteStream(parcial, { mode: 0o600, flags: 'wx' })),
      terminado,
    ]);
    if (!final.includes('-- Dump completed')) throw new Error('La copia quedó incompleta.');
    // Solo una copia terminada tiene el nombre definitivo.
    await rename(parcial, archivo);
  } catch (error) {
    await rm(parcial, { force: true });
    throw error;
  }
  return { archivo: resolve(archivo), bytes: (await stat(archivo)).size };
}

copiar(process.argv[2] ?? 'copias').then(
  (resultado) => console.log(JSON.stringify(resultado)),
  (error) => {
    console.error(`La copia falló: ${error.message}`);
    process.exitCode = 1;
  },
);
