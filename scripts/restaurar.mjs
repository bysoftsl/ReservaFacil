// Restaura una copia en una base NUEVA; nunca escribe en una existente.
// Uso: npm run restaurar -- <archivo.sql.gz> <base nueva>
import { createReadStream } from 'node:fs';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import mysql from 'mysql2/promise';
import { iniciarCliente, leerConexion } from './lib/base-de-datos.mjs';

async function restaurar(archivo, base) {
  if (!archivo || !/^\w{1,64}$/.test(base ?? '')) {
    throw new Error('Uso: npm run restaurar -- <archivo.sql.gz> <base nueva>');
  }
  const inicio = performance.now();
  // Comprueba el archivo entero antes de crear nada: gzip detecta cualquier daño.
  let final = '';
  await pipeline(
    createReadStream(archivo),
    createGunzip(),
    new Writable({
      write(bloque, _codificacion, listo) {
        final = (final + bloque.toString('latin1')).slice(-200);
        listo();
      },
    }),
  );
  if (!final.includes('-- Dump completed')) throw new Error('El archivo no es una copia completa.');

  const { host, port, user, password } = leerConexion();
  const conexion = { host, port, user, password };
  const servidor = await mysql.createConnection(conexion);
  try {
    // Falla si la base ya existe.
    await servidor.query('CREATE DATABASE ?? CHARACTER SET utf8mb4', [base]);
    try {
      const { proceso, terminado } = await iniciarCliente(process.env.DB_CLIENT_BIN || 'mysql', conexion, [
        '--default-character-set=utf8mb4',
        base,
      ]);
      await Promise.all([terminado, pipeline(createReadStream(archivo), createGunzip(), proceso.stdin)]);
      const [migraciones] = await servidor.query('SELECT name FROM ??.migrations ORDER BY id DESC LIMIT 1', [base]);
      return { base, ultimaMigracion: migraciones[0]?.name, segundos: Math.round((performance.now() - inicio) / 1000) };
    } catch (error) {
      // La acaba de crear este programa.
      await servidor.query('DROP DATABASE ??', [base]);
      throw error;
    }
  } finally {
    await servidor.end();
  }
}

restaurar(process.argv[2], process.argv[3]).then(
  (resultado) => console.log(JSON.stringify(resultado)),
  (error) => {
    console.error(`La restauración falló: ${error.message}`);
    process.exitCode = 1;
  },
);
