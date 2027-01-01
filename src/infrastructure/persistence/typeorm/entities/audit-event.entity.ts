import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { auditOutcomes } from '../../../../application/ports/out/audit.port';
import type { AuditAction, AuditOutcome, AuditResource } from '../../../../application/ports/out/audit.port';
import { StaffUser } from './staff-user.entity';

/** Rows are only inserted. The resource has no foreign key, because it can be of any kind. */
@Entity({ name: 'audit_event' })
@Index('ix_audit_occurred', ['occurredAt', 'id'])
@Index('ix_audit_account', ['accountId', 'id'])
@Index('ix_audit_resource', ['resourceType', 'resourceId', 'id'])
export class AuditEvent {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id!: string;

  @Column({ name: 'occurred_at', type: 'datetime', precision: 3 })
  occurredAt!: Date;

  // Not an enum, so that a new action does not need a migration.
  @Column({ type: 'varchar', length: 50 })
  action!: AuditAction;

  @Column({ type: 'enum', enum: auditOutcomes })
  outcome!: AuditOutcome;

  @Column({ name: 'account_id', type: 'bigint', unsigned: true, nullable: true })
  accountId!: string | null;

  @ManyToOne(() => StaffUser, { nullable: true, onDelete: 'RESTRICT', onUpdate: 'RESTRICT' })
  @JoinColumn({ name: 'account_id', foreignKeyConstraintName: 'fk_audit_account' })
  account?: StaffUser | null;

  @Column({ name: 'resource_type', type: 'varchar', length: 50 })
  resourceType!: AuditResource;

  @Column({ name: 'resource_id', type: 'bigint', unsigned: true, nullable: true })
  resourceId!: string | null;

  @Column({ name: 'record_count', type: 'int', unsigned: true, nullable: true })
  recordCount!: number | null;

  /** Field names separated by commas. */
  @Column({ type: 'varchar', length: 255, nullable: true })
  fields!: string | null;

  @Column({ name: 'request_id', type: 'char', length: 36, nullable: true })
  requestId!: string | null;
}
