// Mide el tiempo operativo de la API (RNF-010).
//   npm run disponibilidad -- medir <url de /health> <archivo.csv> [segundos entre comprobaciones]
//   npm run disponibilidad -- informe <archivo.csv> [desde] [hasta] [segundos entre comprobaciones]
// Conviene medir desde otro equipo: así también cuentan los cortes de red y del servidor.
import { appendFile, readFile } from 'node:fs/promises';
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const ESPERA_MAXIMA_MS = 10000;

/** Solo un 200 cuenta como operativo; sin respuesta a tiempo, no lo está. */
export async function comprobar(url) {
  const fecha = new Date().toISOString();
  const inicio = performance.now();
  let operativo = false;
  try {
    const respuesta = await fetch(url, { signal: AbortSignal.timeout(ESPERA_MAXIMA_MS), redirect: 'error' });
    await respuesta.arrayBuffer();
    operativo = respuesta.status === 200;
  } catch {
    // La comprobación fallida ya es el resultado.
  }
  return `${fecha},${operativo ? 'operativo' : 'caido'},${Math.round(performance.now() - inicio)}\n`;
}

/** Porcentaje en [desde, hasta). Los huecos de la medición se cuentan aparte: no se sabe qué pasó en ellos. */
export function calcularInforme(csv, desde, hasta, segundos = 60) {
  const medidas = csv
    .split('\n')
    .map((linea) => linea.trim().split(','))
    .filter(([fecha, estado]) => !Number.isNaN(Date.parse(fecha)) && ['operativo', 'caido'].includes(estado))
    .map(([fecha, estado]) => ({ instante: Date.parse(fecha), operativo: estado === 'operativo' }));
  const inicio = desde === undefined ? medidas[0]?.instante : Date.parse(desde);
  const fin = hasta === undefined ? (medidas.at(-1)?.instante ?? NaN) + 1 : Date.parse(hasta);
  if (!(fin > inicio)) throw new Error('El período no es válido o no hay mediciones.');
  const elegidas = medidas.filter(({ instante }) => instante >= inicio && instante < fin);
  if (elegidas.length === 0) throw new Error('No hay mediciones en el período.');
  const operativas = elegidas.filter(({ operativo }) => operativo).length;
  const esperadas = Math.max(elegidas.length, Math.ceil((fin - inicio) / (segundos * 1000)));
  return {
    desde: new Date(inicio).toISOString(),
    hasta: new Date(fin).toISOString(),
    comprobaciones: elegidas.length,
    caidas: elegidas.length - operativas,
    // Hacia abajo, para no mostrar un 100 % si hubo alguna caída.
    disponibilidadPorcentaje: Math.floor((operativas / elegidas.length) * 100000) / 1000,
    sinMedir: esperadas - elegidas.length,
  };
}

function leerSegundos(texto = '60') {
  const segundos = Number(texto);
  if (!Number.isInteger(segundos) || segundos < 1)
    throw new Error('El intervalo debe ser un número entero de segundos.');
  return segundos;
}

async function ejecutar([orden, ...argumentos]) {
  if (orden === 'medir' && argumentos.length >= 2) {
    const [url, archivo, intervalo] = argumentos;
    const milisegundos = leerSegundos(intervalo) * 1000;
    for (;;) {
      const siguiente = Date.now() + milisegundos;
      await appendFile(archivo, await comprobar(url));
      await esperar(Math.max(0, siguiente - Date.now()));
    }
  }
  if (orden === 'informe' && argumentos.length >= 1) {
    const [archivo, desde, hasta, intervalo] = argumentos;
    const informe = calcularInforme(await readFile(archivo, 'utf8'), desde, hasta, leerSegundos(intervalo));
    console.log(JSON.stringify(informe, null, 2));
    return;
  }
  throw new Error('Uso: medir <url> <archivo.csv> [segundos] | informe <archivo.csv> [desde] [hasta] [segundos]');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  ejecutar(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
