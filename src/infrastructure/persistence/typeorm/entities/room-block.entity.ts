import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { Room } from './room.entity';

@Entity({ name: 'room_block' })
@Index('ix_room_block_interval', ['roomId', 'releasedAt', 'startsOn', 'endsOn'])
@Check('chk_room_block_interval', 'ends_on IS NULL OR ends_on > starts_on')
export class RoomBlock {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'room_id', type: 'bigint', unsigned: true })
  roomId!: string;

  @ManyToOne(() => Room, { nullable: false, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'room_id', foreignKeyConstraintName: 'fk_room_block_room' })
  room!: Room;

  @Column({ name: 'starts_on', type: 'date' })
  startsOn!: string;

  @Column({ name: 'ends_on', type: 'date', nullable: true })
  endsOn!: string | null;

  @Column({ name: 'released_at', type: 'datetime', precision: 3, nullable: true })
  releasedAt!: Date | null;
}
