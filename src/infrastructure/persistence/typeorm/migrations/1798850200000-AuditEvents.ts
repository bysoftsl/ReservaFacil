import { MigrationInterface, QueryRunner } from 'typeorm';

export class AuditEvents1798850200000 implements MigrationInterface {
  name = 'AuditEvents1798850200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`audit_event\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`occurred_at\` datetime(3) NOT NULL, \`action\` varchar(50) NOT NULL, \`outcome\` enum ('exitoso', 'rechazado', 'fallido') NOT NULL, \`account_id\` bigint UNSIGNED NULL, \`resource_type\` varchar(50) NOT NULL, \`resource_id\` bigint UNSIGNED NULL, \`record_count\` int UNSIGNED NULL, \`fields\` varchar(255) NULL, \`request_id\` char(36) NULL, INDEX \`ix_audit_occurred\` (\`occurred_at\`, \`id\`), INDEX \`ix_audit_account\` (\`account_id\`, \`id\`), INDEX \`ix_audit_resource\` (\`resource_type\`, \`resource_id\`, \`id\`), PRIMARY KEY (\`id\`), CONSTRAINT \`fk_audit_account\` FOREIGN KEY (\`account_id\`) REFERENCES \`staff_user\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`audit_event\``);
  }
}
