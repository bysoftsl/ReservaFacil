import type { InventoryPageRequest } from './inventory.port';

export const AUDIT_PORT = Symbol('AUDIT_PORT');

export const auditActions = [
  'iniciar_sesion',
  'crear_usuario',
  'modificar_usuario',
  'desactivar_usuario',
  'crear_tipo_habitacion',
  'modificar_tipo_habitacion',
  'desactivar_tipo_habitacion',
  'crear_habitacion',
  'modificar_habitacion',
  'desactivar_habitacion',
  'cambiar_estado_habitacion',
  'crear_bloqueo',
  'modificar_bloqueo',
  'liberar_bloqueo',
  'crear_tarifa',
  'modificar_tarifa',
  'crear_impuesto_o_cargo',
  'modificar_impuesto_o_cargo',
  'crear_reserva',
  'modificar_reserva',
  'asignar_habitacion',
  'cancelar_reserva',
  'solicitar_cambio',
  'aprobar_cambio',
  'rechazar_cambio',
  'crear_solicitud_en_espera',
  'confirmar_solicitud_en_espera',
  'retirar_solicitud_en_espera',
  'registrar_check_in',
  'registrar_check_out',
  'confirmar_ausencia',
  'corregir_huesped',
  'registrar_pago',
  'registrar_reembolso',
  'consultar_huesped',
  'listar_huespedes',
] as const;
export type AuditAction = (typeof auditActions)[number];

export const auditResources = [
  'usuario',
  'tipo_habitacion',
  'habitacion',
  'bloqueo',
  'tarifa',
  'impuesto_o_cargo',
  'reserva',
  'solicitud_de_cambio',
  'solicitud_en_espera',
] as const;
export type AuditResource = (typeof auditResources)[number];

/** `fallido` is a sign-in with wrong credentials; `rechazado`, an action denied by a permission or a rule. */
export const auditOutcomes = ['exitoso', 'rechazado', 'fallido'] as const;
export type AuditOutcome = (typeof auditOutcomes)[number];

/** RF-062. It never carries values, guest data, passwords nor tokens. */
export interface NewAuditEvent {
  action: AuditAction;
  outcome: AuditOutcome;
  /** In a failed sign-in, the account that somebody tried to use. */
  accountId: string | null;
  resourceType: AuditResource;
  resourceId: string | null;
  /** Only when a single action reads or writes several records. */
  recordCount: number | null;
  /** Names of the fields sent in a modification. */
  fields: string[];
}

export interface AuditEventData extends NewAuditEvent {
  id: string;
  /** ISO 8601 instant in UTC. */
  occurredAt: string;
  /** The `X-Request-Id` of the response. */
  requestId: string | null;
}

export interface AuditQuery extends InventoryPageRequest {
  /** Hotel dates: [from, to). */
  from?: string;
  to?: string;
  action?: AuditAction;
  outcome?: AuditOutcome;
  accountId?: string;
  resourceType?: AuditResource;
  resourceId?: string;
}

export interface AuditPort {
  record(events: NewAuditEvent[]): Promise<void>;
  /** Most recent first. */
  list(query: AuditQuery): Promise<AuditEventData[]>;
}
