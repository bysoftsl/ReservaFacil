import { Check, Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity({ name: 'room_type' })
@Unique('uq_room_type_name', ['name'])
@Check('chk_room_type_capacity', 'max_capacity > 0')
export class RoomType {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'max_capacity', type: 'smallint', unsigned: true })
  maxCapacity!: number;

  @Column({ type: 'boolean', default: true })
  active!: boolean;
}
