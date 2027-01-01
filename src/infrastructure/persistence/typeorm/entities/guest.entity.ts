import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity({ name: 'guest' })
export class Guest {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'full_name', type: 'varchar', length: 200 })
  fullName!: string;

  // Text, so that leading zeros are kept.
  @Column({ name: 'identity_document', type: 'varchar', length: 50 })
  identityDocument!: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone!: string | null;

  @Column({ type: 'varchar', length: 254, nullable: true })
  email!: string | null;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;
}
