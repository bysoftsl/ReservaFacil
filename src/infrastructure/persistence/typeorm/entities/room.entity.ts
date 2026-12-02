import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { RoomState } from '../../../../domain/stay-state-machine';
import { RoomType } from './room-type.entity';

@Entity({ name: 'room' })
@Unique('uq_room_number', ['number'])
@Index('ix_room_type_active', ['roomTypeId', 'active'])
@Check('chk_room_capacity', 'capacity > 0')
export class Room {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ type: 'varchar', length: 32 })
  number!: string;

  @Column({ name: 'room_type_id', type: 'bigint', unsigned: true })
  roomTypeId!: string;

  @ManyToOne(() => RoomType, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'room_type_id', foreignKeyConstraintName: 'fk_room_room_type' })
  roomType!: RoomType;

  @Column({ type: 'smallint', unsigned: true })
  capacity!: number;

  @Column({ type: 'varchar', length: 100 })
  location!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ type: 'boolean', default: true })
  active!: boolean;

  @Column({ name: 'operational_state', type: 'enum', enum: RoomState })
  operationalState!: RoomState;
}
