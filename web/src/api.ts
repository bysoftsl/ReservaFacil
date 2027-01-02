import type { components } from './api-schema';

type Schemas = components['schemas'];
export type Reservation = Schemas['Reserva'];
export type Room = Schemas['Habitacion'];
export type RoomType = Schemas['TipoHabitacion'];
export type Block = Schemas['Bloqueo'];
export type WaitlistRequest = Schemas['SolicitudEnEspera'];
export type ChangeRequest = Schemas['SolicitudDeCambio'];
export type Rate = Schemas['Tarifa'];
export type PricingRule = Schemas['ImpuestoOCargo'];
export type Account = Schemas['Usuario'];
export type AuditEvent = Schemas['EventoAuditoria'];
export type Notice = Schemas['Aviso'];
export type Movement = Schemas['Movimiento'];
export type Balance = Schemas['Saldo'];
export type Availability = Schemas['Disponibilidad'];
export type ReservationStatus = Reservation['status'];
export type CreatedReservation = Schemas['ReservaCreada'];
export type ChangeResult = Schemas['ResultadoCambio'] | Schemas['CambioPendiente'];
export type Role = Schemas['Usuario']['role'];
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** An error with a message that can be shown to the staff. `type` is the last part of the type of the problem. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly type = '',
  ) {
    super(message);
  }
}

// --- Session -------------------------------------------------------------------------------------------------------

export interface Session {
  readonly token: string;
  /** Only to decide what to show: the API checks the permissions in every request. */
  readonly role: Role;
  readonly accountId: string;
  readonly expiresAt: number;
}

// `sessionStorage` is deleted when the tab is closed (RNF-015).
const KEY = 'reservafacil.sesion';
const listeners = new Set<() => void>();
let session = readSession();
let ended = false;
let timer: ReturnType<typeof setTimeout> | undefined;
watchExpiry();

function readSession(): Session | null {
  try {
    const stored = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Session | null;
    return stored !== null && stored.expiresAt > Date.now() ? stored : null;
  } catch {
    return null;
  }
}

function setSession(next: Session | null, endedByServer = false): void {
  session = next;
  ended = endedByServer;
  if (next === null) sessionStorage.removeItem(KEY);
  else sessionStorage.setItem(KEY, JSON.stringify(next));
  watchExpiry();
  for (const listener of listeners) listener();
}

function watchExpiry(): void {
  clearTimeout(timer);
  if (session !== null) timer = setTimeout(() => setSession(null, true), session.expiresAt - Date.now());
}

export const getSession = () => session;
/** Whether the last session ended by itself, and not because the person closed it. */
export const hasSessionEnded = () => ended;
export const logout = () => setSession(null);

export function onSessionChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function login(username: string, password: string): Promise<void> {
  const { accessToken, expiresIn } = await request<Schemas['Token']>('POST', '/auth/login', { username, password });
  const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const { role, sub } = JSON.parse(atob(payload)) as { role: Role; sub: string };
  setSession({ token: accessToken, role, accountId: sub, expiresAt: Date.now() + expiresIn * 1000 });
}

// --- Requests ------------------------------------------------------------------------------------------------------

export async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = session?.token;
  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      // The data of the guests must not stay in the cache of a shared device.
      cache: 'no-store',
      headers: {
        ...(token !== undefined && { Authorization: `Bearer ${token}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    text = await response.text();
  } catch {
    throw new ApiError(
      method === 'GET'
        ? 'No hay conexión con el servidor. Inténtalo de nuevo.'
        : 'Se perdió la conexión. Comprueba si el cambio se guardó antes de repetirlo.',
    );
  }
  if (response.ok) return (text === '' ? undefined : JSON.parse(text)) as T;

  // A late answer to a previous session must not close the current one.
  if (response.status === 401 && token !== undefined && token === session?.token) setSession(null, true);
  const problem = parseProblem(text);
  const type = problem?.type?.split('/').at(-1) ?? '';
  // The detail of a 400 describes the format of the request, which is not for the staff.
  const message =
    response.status === 400
      ? 'Revisa los datos: alguno no tiene un formato válido.'
      : (problem?.detail ?? 'El servidor no está disponible. Inténtalo de nuevo más tarde.');
  throw new ApiError(message, response.status, type);
}

function parseProblem(text: string): { type?: string; detail?: string } | null {
  try {
    return JSON.parse(text) as { type?: string; detail?: string };
  } catch {
    return null;
  }
}

/** Joins the pages of a list, up to `max` records. `more` says whether any was left out. */
export async function collect<T>(
  fetchPage: (limit: number, cursor: string | undefined) => Promise<Page<T>>,
  max = 500,
): Promise<{ items: T[]; more: boolean }> {
  const items: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await fetchPage(100, cursor);
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined && items.length < max);
  return { items, more: cursor !== undefined };
}

type Filters = Record<string, string | undefined>;

export function listAll<T>(path: string, filters: Filters = {}, max?: number) {
  return collect<T>((limit, cursor) => {
    const query = new URLSearchParams({ limit: String(limit) });
    for (const [name, value] of Object.entries({ ...filters, cursor })) if (value) query.set(name, value);
    return request<Page<T>>('GET', `${path}?${query}`);
  }, max);
}

/** RF-077: the text goes in the body, because it may be a name or an identity document. */
export function searchReservations(text: string, filters: Filters, max?: number) {
  const given = Object.fromEntries(Object.entries(filters).filter(([, value]) => value));
  return collect<Reservation>(
    (limit, cursor) =>
      request('POST', '/reservas/busquedas', { text, ...given, limit, ...(cursor !== undefined && { cursor }) }),
    max,
  );
}

export interface Catalog {
  types: Map<string, RoomType>;
  rooms: Map<string, Room>;
}

/** The names of the types and the numbers of the rooms, including the inactive ones. */
export async function loadCatalog(): Promise<Catalog> {
  const [types, rooms] = await Promise.all([listAll<RoomType>('/tipos-habitacion'), listAll<Room>('/habitaciones')]);
  return {
    types: new Map(types.items.map((type) => [type.id, type])),
    rooms: new Map(rooms.items.map((room) => [room.id, room])),
  };
}
