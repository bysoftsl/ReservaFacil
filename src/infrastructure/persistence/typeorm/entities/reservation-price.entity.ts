import { Column, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryGeneratedColumn } from 'typeorm';
import { ReservationPriceLine } from './reservation-price-line.entity';
import { Reservation } from './reservation.entity';

/** A price accepted for a reservation. Rows are only inserted. */
@Entity({ name: 'reservation_price' })
@Index('uq_reservation_price_version', ['reservationId', 'version'], { unique: true })
export class ReservationPrice {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'reservation_id', type: 'bigint', unsigned: true })
  reservationId!: string;

  @ManyToOne(() => Reservation, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'reservation_id', foreignKeyConstraintName: 'fk_reservation_price_reservation' })
  reservation!: Reservation;

  @Column({ type: 'int', unsigned: true })
  version!: number;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt!: Date;

  @Column({ name: 'base_amount_usd', type: 'decimal', precision: 15, scale: 2 })
  baseAmountUsd!: string;

  @Column({ name: 'total_usd', type: 'decimal', precision: 19, scale: 2 })
  totalUsd!: string;

  @OneToMany(() => ReservationPriceLine, (line) => line.price)
  lines!: ReservationPriceLine[];
}
