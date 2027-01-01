import { Check, Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { RoomType } from './room-type.entity';

@Entity({ name: 'room_rate' })
@Unique('uq_room_rate_type_night', ['roomTypeId', 'night'])
@Check('chk_room_rate_amount', 'amount_usd > 0')
export class RoomRate {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'room_type_id', type: 'bigint', unsigned: true })
  roomTypeId!: string;

  @ManyToOne(() => RoomType, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'room_type_id', foreignKeyConstraintName: 'fk_room_rate_room_type' })
  roomType!: RoomType;

  @Column({ type: 'date' })
  night!: string;

  // DECIMAL is read as a string, so no precision is lost.
  @Column({ name: 'amount_usd', type: 'decimal', precision: 13, scale: 2 })
  amountUsd!: string;
}
