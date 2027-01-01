import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** Las variables que ya están en el entorno tienen prioridad sobre .env, igual que en la aplicación. */
export function leerConexion() {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const { DB_HOST, DB_PORT = '3306', DB_USER, DB_PASSWORD, DB_NAME } = process.env;
  if (!DB_HOST || !DB_USER || DB_PASSWORD === undefined || !DB_NAME) {
    throw new Error('Faltan DB_HOST, DB_USER, DB_PASSWORD o DB_NAME.');
  }
  return { host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD, database: DB_NAME };
}

/**
 * Inicia un cliente de MySQL/MariaDB. La contraseña va en un archivo temporal solo legible por el usuario, porque en los
 * argumentos la vería cualquiera que liste los procesos. `terminado` falla si el programa falla.
 */
export async function iniciarCliente(programa, { host, port, user, password }, argumentos) {
  const carpeta = await mkdtemp(join(tmpdir(), 'reservafacil-'));
  const opciones = join(carpeta, 'cliente.cnf');
  const valor = (texto) => `"${texto.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
  await writeFile(
    opciones,
    `[client]\nhost=${valor(host)}\nport=${port}\nuser=${valor(user)}\npassword=${valor(password)}\n`,
    { mode: 0o600 },
  );
  const proceso = spawn(programa, [`--defaults-extra-file=${opciones}`, ...argumentos], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let errores = '';
  proceso.stderr.on('data', (texto) => (errores += texto));
  const terminado = new Promise((resolve, reject) => {
    proceso.once('error', (error) => reject(new Error(`No se pudo ejecutar ${programa}: ${error.message}`)));
    proceso.once('close', (codigo) =>
      codigo === 0 ? resolve() : reject(new Error(`${programa} terminó con el código ${codigo}: ${errores.trim()}`)),
    );
  }).finally(() => rm(carpeta, { recursive: true, force: true }));
  return { proceso, terminado };
}
