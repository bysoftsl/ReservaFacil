import { auditActions, auditOutcomes, auditResources } from '../../../application/ports/out/audit.port';
import { ReservationState, RoomState } from '../../../domain/stay-state-machine';

/** The part of JSON Schema 2020-12 (the dialect of OpenAPI 3.1) that the contract uses. */
export interface JsonSchema {
  type?: string | string[];
  description?: string;
  format?: string;
  pattern?: string;
  enum?: readonly (string | null)[];
  const?: string | number;
  default?: unknown;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  items?: JsonSchema;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  oneOf?: JsonSchema[];
  $ref?: string;
}

type Properties = Record<string, JsonSchema>;

/** Responses always carry every property, and nothing else. */
const object = (properties: Properties): JsonSchema => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required: Object.keys(properties),
});
const ref = (name: string): JsonSchema => ({ $ref: `#/components/schemas/${name}` });
const list = (items: JsonSchema): JsonSchema => ({ type: 'array', items });
const nullable = (schema: JsonSchema): JsonSchema => ({ ...schema, type: [schema.type as string, 'null'] });
const oneOf = (values: readonly string[]): JsonSchema => ({ type: 'string', enum: values });
const only = (value: string): JsonSchema => ({ type: 'string', const: value });
const page = (name: string, extra: Properties = {}) =>
  object({
    items: list(ref(name)),
    nextCursor: nullable({ type: 'string', description: 'Cursor de la página siguiente; `null` en la última.' }),
    ...extra,
  });

const text: JsonSchema = { type: 'string' };
const flag: JsonSchema = { type: 'boolean' };
const count: JsonSchema = { type: 'integer', minimum: 0 };
const id: JsonSchema = { type: 'string', pattern: '^[1-9]\\d{0,19}$' };
const date: JsonSchema = { type: 'string', format: 'date', description: 'Fecha del hotel (America/Guayaquil).' };
const instant: JsonSchema = { type: 'string', format: 'date-time', pattern: 'Z$', description: 'Instante en UTC.' };
const amount: JsonSchema = { type: 'string', pattern: '^\\d+\\.\\d{2}$', description: 'Importe decimal en texto.' };
const currency = only('USD');

const room: Properties = {
  id,
  number: text,
  roomTypeId: id,
  capacity: count,
  location: text,
  description: nullable(text),
  active: flag,
  operationalState: oneOf(Object.values(RoomState)),
};
const stayOption: Properties = {
  roomTypeId: id,
  roomId: nullable(id),
  arrival: date,
  departure: { ...date, description: 'Fecha del hotel (America/Guayaquil), excluida de la estancia.' },
  guests: count,
};
const requestedStay: Properties = { ...stayOption, guest: ref('Huesped') };
const reservation: Properties = {
  id,
  ...requestedStay,
  status: oneOf(Object.values(ReservationState)),
  baseAmountUsd: amount,
  totalUsd: amount,
  cancellationReason: nullable(text),
  checkedInAt: nullable(instant),
  checkedOutAt: nullable(instant),
  currency,
};
const waitlistRequest: Properties = {
  id,
  ...requestedStay,
  status: oneOf(['en_espera', 'confirmada', 'vencida', 'retirada']),
  requestedAt: instant,
  originalReservationId: nullable(id),
  confirmedReservationId: nullable(id),
};
const rule: Properties = {
  kind: oneOf(['impuesto', 'cargo']),
  name: text,
  mode: oneOf(['porcentaje', 'fijo_por_estancia', 'fijo_por_noche']),
  value: { type: 'string', pattern: '^\\d+(\\.\\d{1,6})?$', description: 'Porcentaje o importe, según `mode`.' },
  appliesToCharges: flag,
};
const movement: Properties = {
  id,
  reservationId: id,
  type: oneOf(['anticipo', 'pago_parcial', 'pago_completo', 'reembolso']),
  amountUsd: amount,
  method: oneOf(['efectivo', 'tarjeta', 'transferencia', 'otro']),
  reference: nullable(text),
  reason: nullable(text),
  recordedBy: id,
  recordedAt: instant,
  currency,
};
const rateProblems = list(object({ night: date, reason: oneOf(['tarifa_ausente', 'tarifas_solapadas']) }));
const problem: Properties = {
  type: { type: 'string', format: 'uri', description: 'Categoría estable del error.' },
  title: text,
  status: { type: 'integer', minimum: 400, maximum: 599 },
  detail: text,
  instance: { type: 'string', pattern: '^urn:uuid:[0-9a-f-]{36}$', description: '`urn:uuid:` y el `X-Request-Id`.' },
};

export const schemas = {
  ProblemDetails: {
    ...object({ ...problem, roomTypeId: id, rateProblems }),
    required: Object.keys(problem),
    description: 'RFC 9457. `roomTypeId` y `rateProblems` solo aparecen cuando faltan tarifas o se solapan.',
  },
  Salud: object({ status: only('ok') }),
  Credenciales: object({ username: { type: 'string', minLength: 1 }, password: { type: 'string', minLength: 1 } }),
  Token: object({ accessToken: text, tokenType: only('Bearer'), expiresIn: { ...count, description: 'Segundos.' } }),
  Usuario: object({ id, username: text, role: oneOf(['administrador', 'recepcionista']), active: flag }),
  PaginaUsuarios: page('Usuario'),
  TipoHabitacion: object({ id, name: text, description: nullable(text), maxCapacity: count, active: flag }),
  PaginaTiposHabitacion: page('TipoHabitacion'),
  Habitacion: object(room),
  PaginaHabitaciones: page('Habitacion'),
  Bloqueo: object({ id, roomId: id, startsOn: date, endsOn: nullable(date), releasedAt: nullable(instant) }),
  PaginaBloqueos: page('Bloqueo'),
  Disponibilidad: object({
    arrival: date,
    departure: date,
    guests: count,
    items: list(
      object({
        roomTypeId: id,
        name: text,
        additionalReservations: count,
        rooms: list(object({ id, number: text, capacity: count, location: text, description: nullable(text) })),
        baseAmountUsd: nullable(amount),
        concepts: list(ref('ConceptoAplicado')),
        totalUsd: nullable(amount),
        currency,
        rateProblems,
      }),
    ),
  }),
  Tarifa: object({ id, roomTypeId: id, night: date, amountUsd: amount, currency }),
  PaginaTarifas: page('Tarifa'),
  TarifasCreadas: object({ items: list(ref('Tarifa')) }),
  ImpuestoOCargo: object({ id, ...rule, active: flag }),
  PaginaImpuestosYCargos: page('ImpuestoOCargo'),
  ConceptoAplicado: object({ ruleId: id, ...rule, amountUsd: amount }),
  Huesped: object({
    fullName: text,
    identityDocument: text,
    phone: nullable(text),
    email: nullable(text),
    notes: nullable(text),
  }),
  Reserva: object(reservation),
  PaginaReservas: page('Reserva'),
  ReservaCreada: {
    oneOf: [
      object({ resultado: only('reserva_confirmada'), ...reservation }),
      object({ resultado: only('solicitud_en_espera'), ...waitlistRequest }),
    ],
  },
  ResultadoCambio: {
    oneOf: [
      object({ resultado: only('reserva_actualizada'), reserva: ref('Reserva') }),
      object({
        resultado: only('reserva_cancelada_y_en_espera'),
        reserva: ref('Reserva'),
        solicitudEnEspera: ref('SolicitudEnEspera'),
      }),
    ],
  },
  CambioPendiente: object({ resultado: only('cambio_pendiente'), solicitudDeCambio: ref('SolicitudDeCambio') }),
  SolicitudDeCambio: object({
    id,
    reservationId: id,
    ...stayOption,
    status: oneOf(['pendiente', 'aprobada', 'rechazada', 'anulada']),
    requestedBy: id,
    requestedAt: instant,
    resolvedBy: nullable(id),
    resolvedAt: nullable(instant),
  }),
  PaginaSolicitudesDeCambio: page('SolicitudDeCambio'),
  SolicitudEnEspera: object(waitlistRequest),
  PaginaSolicitudesEnEspera: page('SolicitudEnEspera'),
  Entrada: object({ reserva: ref('Reserva'), habitacion: ref('Habitacion') }),
  Salida: object({ reserva: ref('Reserva'), habitacion: ref('Habitacion'), saldo: ref('Saldo') }),
  Importe: object({
    id,
    version: count,
    createdAt: instant,
    nights: list(object({ night: date, amountUsd: amount })),
    baseAmountUsd: amount,
    concepts: list(ref('ConceptoAplicado')),
    totalUsd: amount,
    currency,
  }),
  PaginaImportes: page('Importe'),
  Saldo: object({
    totalUsd: amount,
    paidUsd: amount,
    refundedUsd: amount,
    netPaidUsd: amount,
    pendingUsd: amount,
    creditUsd: amount,
    currency,
  }),
  Movimiento: object(movement),
  MovimientoCreado: object({ ...movement, saldo: ref('Saldo') }),
  PaginaMovimientos: page('Movimiento', { saldo: ref('Saldo') }),
  Aviso: object({
    id,
    type: oneOf(['disponibilidad', 'salida_tardia', 'posible_ausencia']),
    status: oneOf(['vigente', 'cerrado']),
    createdAt: instant,
    closedAt: nullable(instant),
    waitlistRequestId: nullable(id),
    reservationId: nullable(id),
    stay: object(stayOption),
  }),
  PaginaAvisos: page('Aviso'),
  EventoAuditoria: object({
    id,
    occurredAt: instant,
    action: oneOf(auditActions),
    outcome: oneOf(auditOutcomes),
    accountId: nullable(id),
    resourceType: oneOf(auditResources),
    resourceId: nullable(id),
    recordCount: nullable(count),
    fields: list(text),
    requestId: nullable({ type: 'string', format: 'uuid' }),
  }),
  PaginaEventosAuditoria: page('EventoAuditoria'),
} satisfies Record<string, JsonSchema>;

export type SchemaName = keyof typeof schemas;
