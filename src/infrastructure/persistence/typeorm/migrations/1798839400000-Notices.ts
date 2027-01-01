import { MigrationInterface, QueryRunner } from 'typeorm';

const foreignKey = (name: string, column: string, table: string) =>
  `CONSTRAINT \`${name}\` FOREIGN KEY (\`${column}\`) REFERENCES \`${table}\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`;

export class Notices1798839400000 implements MigrationInterface {
  name = 'Notices1798839400000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`waitlist_request\` MODIFY \`status\` enum ('en_espera', 'confirmada', 'vencida', 'retirada') NOT NULL, ADD \`confirmed_reservation_id\` bigint UNSIGNED NULL, ADD UNIQUE INDEX \`uq_waitlist_confirmed\` (\`confirmed_reservation_id\`), ADD ${foreignKey('fk_waitlist_confirmed', 'confirmed_reservation_id', 'reservation')}`,
    );
    await queryRunner.query(
      `CREATE TABLE \`notice\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`type\` enum ('disponibilidad', 'salida_tardia', 'posible_ausencia') NOT NULL, \`created_at\` datetime(3) NOT NULL, \`closed_at\` datetime(3) NULL, \`open_key\` varchar(64) NULL, \`waitlist_request_id\` bigint UNSIGNED NULL, \`reservation_id\` bigint UNSIGNED NULL, UNIQUE INDEX \`uq_notice_open\` (\`open_key\`), INDEX \`ix_notice_waitlist\` (\`waitlist_request_id\`), INDEX \`ix_notice_reservation\` (\`reservation_id\`), INDEX \`ix_notice_closed\` (\`closed_at\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_notice_subject\` CHECK ((\`type\` = 'disponibilidad' AND \`waitlist_request_id\` IS NOT NULL AND \`reservation_id\` IS NULL) OR (\`type\` <> 'disponibilidad' AND \`waitlist_request_id\` IS NULL AND \`reservation_id\` IS NOT NULL)), CONSTRAINT \`chk_notice_open\` CHECK ((\`closed_at\` IS NULL AND \`open_key\` IS NOT NULL) OR (\`closed_at\` IS NOT NULL AND \`open_key\` IS NULL)), ${[
        foreignKey('fk_notice_waitlist', 'waitlist_request_id', 'waitlist_request'),
        foreignKey('fk_notice_reservation', 'reservation_id', 'reservation'),
      ].join(', ')}) ENGINE=InnoDB`,
    );
  }

  // Fails, without losing data, if some request is already expired or withdrawn: the old column has no such states.
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`waitlist_request\` MODIFY \`status\` enum ('en_espera', 'confirmada') NOT NULL`,
    );
    await queryRunner.query(`DROP TABLE \`notice\``);
    await queryRunner.query(`ALTER TABLE \`waitlist_request\` DROP FOREIGN KEY \`fk_waitlist_confirmed\``);
    await queryRunner.query(
      `ALTER TABLE \`waitlist_request\` DROP INDEX \`uq_waitlist_confirmed\`, DROP COLUMN \`confirmed_reservation_id\``,
    );
  }
}
