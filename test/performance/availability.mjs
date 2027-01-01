// CA-068: 10 usuarios simultáneos y 100 consultas de disponibilidad. Uso: npm run test:rendimiento
import assert from 'node:assert/strict';
import { cpus, totalmem } from 'node:os';
import { DataSource } from 'typeorm';
import ormconfig from '../../dist/infrastructure/persistence/typeorm/ormconfig.js';
import startApi from '../e2e/support/global-setup.mjs';

const USERS = 10;
const QUERIES = 100;
const LIMIT_MS = 5000;
const DAY = 86400000;

const stop = await startApi();
try {
  const source = await new DataSource({
    ...ormconfig.default.options,
    database: process.env.E2E_DATABASE,
  }).initialize();
  const today = new Date(Date.now() - 5 * 3600000).toISOString().slice(0, 10);
  const date = (days) => new Date(Date.parse(today) + days * DAY).toISOString().slice(0, 10);
  let reservations;
  try {
    reservations = await seed(source, date);
  } finally {
    await source.destroy();
  }

  const base = `${process.env.E2E_BASE_URL}/api/v1`;
  const login = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'recepcionista', password: 'integration-password' }),
  });
  const headers = { Authorization: `Bearer ${(await login.json()).accessToken}` };

  const times = [];
  let found = 0;
  let next = 0;
  const user = async () => {
    while (next < QUERIES) {
      const query = next++;
      const arrival = (query * 37) % 340;
      const path = `/disponibilidad?arrival=${date(arrival)}&departure=${date(arrival + 1 + (query % 14))}&guests=${1 + (query % 2)}`;
      const start = performance.now();
      const response = await fetch(`${base}${path}`, { headers });
      const body = await response.json();
      times.push(performance.now() - start);
      assert.equal(response.status, 200, JSON.stringify(body));
      assert.equal(body.items.length, 3);
      if (body.items.some(({ rooms }) => rooms.length > 0)) found += 1;
    }
  };
  await Promise.all(Array.from({ length: USERS }, user));

  times.sort((a, b) => a - b);
  const onTime = times.filter((time) => time <= LIMIT_MS).length;
  const at = (ratio) => Math.round(times[Math.ceil(times.length * ratio) - 1]);
  console.log(
    JSON.stringify(
      {
        fecha: new Date().toISOString(),
        equipo: `${cpus()[0].model.trim()} (${cpus().length} hilos), ${Math.round(totalmem() / 2 ** 30)} GB, Node.js ${process.version}`,
        datos: { habitaciones: 20, tipos: 3, reservas: reservations, diasDeTarifas: 366 },
        carga: { usuariosSimultaneos: USERS, consultas: times.length, conHabitacionesLibres: found },
        milisegundos: { mediana: at(0.5), p95: at(0.95), maximo: at(1) },
        respuestasEnCincoSegundos: onTime,
      },
      null,
      2,
    ),
  );
  assert.equal(times.length, QUERIES);
  assert.ok(onTime >= QUERIES * 0.95, `only ${onTime} answers in ${LIMIT_MS} ms`);
} finally {
  await stop();
}

/** 20 rooms, a year of rates and, for each room, stays of 1 to 5 nights with short gaps; a third, without assigned room. */
async function seed(source, date) {
  const insert = async (table, rows) => {
    const columns = Object.keys(rows[0]);
    for (let index = 0; index < rows.length; index += 500) {
      const values = rows.slice(index, index + 500).map((row) => columns.map((column) => row[column]));
      await source.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ?`, [values]);
    }
  };
  const ids = async (table) => (await source.query(`SELECT id FROM ${table} ORDER BY id`)).map(({ id }) => id);

  await insert(
    'room_type',
    ['Sencilla', 'Doble', 'Suite'].map((name) => ({ name, max_capacity: 2, active: 1 })),
  );
  const types = await ids('room_type');
  const rooms = Array.from({ length: 20 }, (_, index) => ({
    number: String(101 + index),
    room_type_id: types[index % 3],
    capacity: 2,
    location: 'Planta 1',
    active: 1,
    operational_state: 'lista_para_ocupar',
  }));
  await insert('room', rooms);
  const roomIds = await ids('room');
  await insert(
    'room_rate',
    types.flatMap((type) =>
      Array.from({ length: 366 }, (_, day) => ({ room_type_id: type, night: date(day), amount_usd: '80.00' })),
    ),
  );

  const stays = [];
  rooms.forEach(({ room_type_id }, index) => {
    for (let day = index % 4, turn = index; day < 355; turn += 1) {
      const nights = 1 + (turn % 5);
      stays.push({
        room_type_id,
        room_id: turn % 3 === 0 ? null : roomIds[index],
        arrival_on: date(day),
        departure_on: date(day + nights),
      });
      day += nights + (turn % 3);
    }
  });
  await insert(
    'guest',
    stays.map((_, index) => ({ full_name: `Huésped ${index}`, identity_document: String(index) })),
  );
  const guests = await ids('guest');
  await insert(
    'reservation',
    stays.map((stay, index) => ({
      ...stay,
      guest_id: guests[index],
      guest_count: 2,
      status: 'confirmada',
      base_amount_usd: '80.00',
      total_usd: '80.00',
    })),
  );
  return stays.length;
}
