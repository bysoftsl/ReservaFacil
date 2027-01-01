import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { ReservationState } from '../../../../domain/stay-state-machine';
import { Guest } from './guest.entity';
import { RoomType } from './room-type.entity';
import { Room } from './room.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;

@Entity({ name: 'reservation' })
@Index('ix_reservation_guest', ['guestId'])
@Index('ix_reservation_type', ['roomTypeId', 'status', 'departureOn'])
@Index('ix_reservation_dates', ['status', 'arrivalOn', 'departureOn'])
@Index('ix_reservation_room', ['roomId', 'status', 'arrivalOn', 'departureOn'])
@Check('chk_reservation_dates', 'departure_on > arrival_on')
@Check('chk_reservation_guests', 'guest_count > 0')
export class Reservation {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'guest_id', type: 'bigint', unsigned: true })
  guestId!: string;

  @ManyToOne(() => Guest, { nullable: false, ...restrict })
  @JoinColumn({ name: 'guest_id', foreignKeyConstraintName: 'fk_reservation_guest' })
  guest!: Guest;

  @Column({ name: 'room_type_id', type: 'bigint', unsigned: true })
  roomTypeId!: string;

  @ManyToOne(() => RoomType, { nullable: false, ...restrict })
  @JoinColumn({ name: 'room_type_id', foreignKeyConstraintName: 'fk_reservation_room_type' })
  roomType!: RoomType;

  @Column({ name: 'room_id', type: 'bigint', unsigned: true, nullable: true })
  roomId!: string | null;

  @ManyToOne(() => Room, { nullable: true, ...restrict })
  @JoinColumn({ name: 'room_id', foreignKeyConstraintName: 'fk_reservation_room' })
  room!: Room | null;

  @Column({ name: 'arrival_on', type: 'date' })
  arrivalOn!: string;

  @Column({ name: 'departure_on', type: 'date' })
  departureOn!: string;

  @Column({ name: 'guest_count', type: 'smallint', unsigned: true })
  guestCount!: number;

  @Column({ type: 'enum', enum: ReservationState })
  status!: ReservationState;

  // Wider than a nightly rate, because it adds up to 90 of them.
  @Column({ name: 'base_amount_usd', type: 'decimal', precision: 15, scale: 2 })
  baseAmountUsd!: string;

  /** Total of the last version in `reservation_price`. */
  @Column({ name: 'total_usd', type: 'decimal', precision: 19, scale: 2 })
  totalUsd!: string;

  @Column({ name: 'cancellation_reason', type: 'varchar', length: 500, nullable: true })
  cancellationReason!: string | null;

  @Column({ name: 'checked_in_at', type: 'datetime', precision: 3, nullable: true })
  checkedInAt!: Date | null;

  @Column({ name: 'checked_out_at', type: 'datetime', precision: 3, nullable: true })
  checkedOutAt!: Date | null;
}
