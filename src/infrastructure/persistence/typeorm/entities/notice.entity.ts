import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { NoticeType } from '../../../../application/ports/out/notices.port';
import { Reservation } from './reservation.entity';
import { WaitlistRequest } from './waitlist-request.entity';

const restrict = { onDelete: 'RESTRICT', onUpdate: 'RESTRICT' } as const;
const noticeTypes = ['disponibilidad', 'salida_tardia', 'posible_ausencia'] satisfies NoticeType[];

@Entity({ name: 'notice' })
@Index('ix_notice_waitlist', ['waitlistRequestId'])
@Index('ix_notice_reservation', ['reservationId'])
@Index('ix_notice_closed', ['closedAt'])
@Check(
  'chk_notice_subject',
  "(type = 'disponibilidad' AND waitlist_request_id IS NOT NULL AND reservation_id IS NULL) OR (type <> 'disponibilidad' AND waitlist_request_id IS NULL AND reservation_id IS NOT NULL)",
)
@Check(
  'chk_notice_open',
  '(closed_at IS NULL AND open_key IS NOT NULL) OR (closed_at IS NOT NULL AND open_key IS NULL)',
)
export class Notice {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ type: 'enum', enum: noticeTypes })
  type!: NoticeType;

  @Column({ name: 'created_at', type: 'datetime', precision: 3 })
  createdAt!: Date;

  @Column({ name: 'closed_at', type: 'datetime', precision: 3, nullable: true })
  closedAt!: Date | null;

  /** `type:subject` while the notice is open and `null` afterwards: only one can be open for the same subject. */
  @Index('uq_notice_open', { unique: true })
  @Column({ name: 'open_key', type: 'varchar', length: 64, nullable: true })
  openKey!: string | null;

  @Column({ name: 'waitlist_request_id', type: 'bigint', unsigned: true, nullable: true })
  waitlistRequestId!: string | null;

  @ManyToOne(() => WaitlistRequest, { nullable: true, ...restrict })
  @JoinColumn({ name: 'waitlist_request_id', foreignKeyConstraintName: 'fk_notice_waitlist' })
  waitlistRequest!: WaitlistRequest | null;

  @Column({ name: 'reservation_id', type: 'bigint', unsigned: true, nullable: true })
  reservationId!: string | null;

  @ManyToOne(() => Reservation, { nullable: true, ...restrict })
  @JoinColumn({ name: 'reservation_id', foreignKeyConstraintName: 'fk_notice_reservation' })
  reservation!: Reservation | null;
}
