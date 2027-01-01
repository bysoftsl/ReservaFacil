import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { PaymentMethod } from '../../../../application/ports/out/reservations.port';
import type { MovementType } from '../../../../domain/payments/balance';
import { Reservation } from './reservation.entity';
import { StaffUser } from './staff-user.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;
const types = ['anticipo', 'pago_parcial', 'pago_completo', 'reembolso'] satisfies MovementType[];
const methods = ['efectivo', 'tarjeta', 'transferencia', 'otro'] satisfies PaymentMethod[];

/** Rows are only inserted. */
@Entity({ name: 'payment_movement' })
@Index('ix_movement_reservation', ['reservationId'])
@Index('ix_movement_recorder', ['recordedBy'])
@Check('chk_movement_amount', 'amount_usd > 0')
@Check('chk_movement_refund', "type <> 'reembolso' OR reason IS NOT NULL")
export class PaymentMovement {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'reservation_id', type: 'bigint', unsigned: true })
  reservationId!: string;

  @ManyToOne(() => Reservation, { nullable: false, ...restrict })
  @JoinColumn({ name: 'reservation_id', foreignKeyConstraintName: 'fk_movement_reservation' })
  reservation!: Reservation;

  @Column({ type: 'enum', enum: types })
  type!: MovementType;

  @Column({ name: 'amount_usd', type: 'decimal', precision: 13, scale: 2 })
  amountUsd!: string;

  @Column({ type: 'enum', enum: methods })
  method!: PaymentMethod;

  @Column({ type: 'varchar', length: 100, nullable: true })
  reference!: string | null;

  @Column({ type: 'varchar', length: 500, nullable: true })
  reason!: string | null;

  @Column({ name: 'recorded_by', type: 'bigint', unsigned: true })
  recordedBy!: string;

  @ManyToOne(() => StaffUser, { nullable: false, ...restrict })
  @JoinColumn({ name: 'recorded_by', foreignKeyConstraintName: 'fk_movement_recorder' })
  recorder!: StaffUser;

  @Column({ name: 'recorded_at', type: 'datetime', precision: 3 })
  recordedAt!: Date;
}
