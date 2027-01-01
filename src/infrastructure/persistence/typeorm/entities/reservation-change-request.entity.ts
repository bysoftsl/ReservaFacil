import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { ChangeRequestState } from '../../../../application/ports/out/reservations.port';
import { Reservation } from './reservation.entity';
import { RoomType } from './room-type.entity';
import { Room } from './room.entity';
import { StaffUser } from './staff-user.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;
const changeRequestStates = ['pendiente', 'aprobada', 'rechazada', 'anulada'] satisfies ChangeRequestState[];

@Entity({ name: 'reservation_change_request' })
@Index('ix_change_request_reservation', ['reservationId', 'status'])
@Index('ix_change_request_status', ['status'])
@Index('ix_change_request_type', ['roomTypeId'])
@Index('ix_change_request_room', ['roomId'])
@Index('ix_change_request_requester', ['requestedBy'])
@Index('ix_change_request_resolver', ['resolvedBy'])
@Check('chk_change_request_dates', 'departure_on > arrival_on')
@Check('chk_change_request_guests', 'guest_count > 0')
export class ReservationChangeRequest {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'reservation_id', type: 'bigint', unsigned: true })
  reservationId!: string;

  @ManyToOne(() => Reservation, { nullable: false, ...restrict })
  @JoinColumn({ name: 'reservation_id', foreignKeyConstraintName: 'fk_change_request_reservation' })
  reservation!: Reservation;

  @Column({ name: 'room_type_id', type: 'bigint', unsigned: true })
  roomTypeId!: string;

  @ManyToOne(() => RoomType, { nullable: false, ...restrict })
  @JoinColumn({ name: 'room_type_id', foreignKeyConstraintName: 'fk_change_request_room_type' })
  roomType!: RoomType;

  @Column({ name: 'room_id', type: 'bigint', unsigned: true, nullable: true })
  roomId!: string | null;

  @ManyToOne(() => Room, { nullable: true, ...restrict })
  @JoinColumn({ name: 'room_id', foreignKeyConstraintName: 'fk_change_request_room' })
  room!: Room | null;

  @Column({ name: 'arrival_on', type: 'date' })
  arrivalOn!: string;

  @Column({ name: 'departure_on', type: 'date' })
  departureOn!: string;

  @Column({ name: 'guest_count', type: 'smallint', unsigned: true })
  guestCount!: number;

  @Column({ type: 'enum', enum: changeRequestStates })
  status!: ChangeRequestState;

  @Column({ name: 'requested_by', type: 'bigint', unsigned: true })
  requestedBy!: string;

  @ManyToOne(() => StaffUser, { nullable: false, ...restrict })
  @JoinColumn({ name: 'requested_by', foreignKeyConstraintName: 'fk_change_request_requester' })
  requester!: StaffUser;

  @Column({ name: 'requested_at', type: 'datetime', precision: 3 })
  requestedAt!: Date;

  @Column({ name: 'resolved_by', type: 'bigint', unsigned: true, nullable: true })
  resolvedBy!: string | null;

  @ManyToOne(() => StaffUser, { nullable: true, ...restrict })
  @JoinColumn({ name: 'resolved_by', foreignKeyConstraintName: 'fk_change_request_resolver' })
  resolver!: StaffUser | null;

  @Column({ name: 'resolved_at', type: 'datetime', precision: 3, nullable: true })
  resolvedAt!: Date | null;
}
