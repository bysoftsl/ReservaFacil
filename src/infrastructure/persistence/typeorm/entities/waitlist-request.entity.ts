import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { WaitlistState } from '../../../../application/ports/out/reservations.port';
import { Guest } from './guest.entity';
import { Reservation } from './reservation.entity';
import { RoomType } from './room-type.entity';
import { Room } from './room.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;
const waitlistStates = ['en_espera', 'confirmada', 'vencida', 'retirada'] satisfies WaitlistState[];

@Entity({ name: 'waitlist_request' })
@Index('ix_waitlist_guest', ['guestId'])
@Index('ix_waitlist_type', ['roomTypeId', 'status', 'requestedAt'])
@Index('ix_waitlist_room', ['roomId'])
@Index('ix_waitlist_original', ['originalReservationId'])
@Check('chk_waitlist_dates', 'departure_on > arrival_on')
@Check('chk_waitlist_guests', 'guest_count > 0')
export class WaitlistRequest {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'guest_id', type: 'bigint', unsigned: true })
  guestId!: string;

  @ManyToOne(() => Guest, { nullable: false, ...restrict })
  @JoinColumn({ name: 'guest_id', foreignKeyConstraintName: 'fk_waitlist_guest' })
  guest!: Guest;

  @Column({ name: 'room_type_id', type: 'bigint', unsigned: true })
  roomTypeId!: string;

  @ManyToOne(() => RoomType, { nullable: false, ...restrict })
  @JoinColumn({ name: 'room_type_id', foreignKeyConstraintName: 'fk_waitlist_room_type' })
  roomType!: RoomType;

  @Column({ name: 'room_id', type: 'bigint', unsigned: true, nullable: true })
  roomId!: string | null;

  @ManyToOne(() => Room, { nullable: true, ...restrict })
  @JoinColumn({ name: 'room_id', foreignKeyConstraintName: 'fk_waitlist_room' })
  room!: Room | null;

  @Column({ name: 'arrival_on', type: 'date' })
  arrivalOn!: string;

  @Column({ name: 'departure_on', type: 'date' })
  departureOn!: string;

  @Column({ name: 'guest_count', type: 'smallint', unsigned: true })
  guestCount!: number;

  @Column({ type: 'enum', enum: waitlistStates })
  status!: WaitlistState;

  @Column({ name: 'requested_at', type: 'datetime', precision: 3 })
  requestedAt!: Date;

  @Column({ name: 'original_reservation_id', type: 'bigint', unsigned: true, nullable: true })
  originalReservationId!: string | null;

  @ManyToOne(() => Reservation, { nullable: true, ...restrict })
  @JoinColumn({ name: 'original_reservation_id', foreignKeyConstraintName: 'fk_waitlist_original' })
  originalReservation!: Reservation | null;

  @Index('uq_waitlist_confirmed', { unique: true })
  @Column({ name: 'confirmed_reservation_id', type: 'bigint', unsigned: true, nullable: true })
  confirmedReservationId!: string | null;

  @ManyToOne(() => Reservation, { nullable: true, ...restrict })
  @JoinColumn({ name: 'confirmed_reservation_id', foreignKeyConstraintName: 'fk_waitlist_confirmed' })
  confirmedReservation!: Reservation | null;
}
