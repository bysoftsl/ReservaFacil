import { MigrationInterface, QueryRunner } from 'typeorm';

const foreignKey = (name: string, column: string, table: string) =>
  `CONSTRAINT \`${name}\` FOREIGN KEY (\`${column}\`) REFERENCES \`${table}\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`;

export class ReservationChanges1798835800000 implements MigrationInterface {
  name = 'ReservationChanges1798835800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`reservation\` ADD \`cancellation_reason\` varchar(500) NULL`);
    await queryRunner.query(
      `ALTER TABLE \`waitlist_request\` ADD \`original_reservation_id\` bigint UNSIGNED NULL, ADD INDEX \`ix_waitlist_original\` (\`original_reservation_id\`), ADD ${foreignKey('fk_waitlist_original', 'original_reservation_id', 'reservation')}`,
    );
    await queryRunner.query(
      `CREATE TABLE \`reservation_change_request\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`reservation_id\` bigint UNSIGNED NOT NULL, \`room_type_id\` bigint UNSIGNED NOT NULL, \`room_id\` bigint UNSIGNED NULL, \`arrival_on\` date NOT NULL, \`departure_on\` date NOT NULL, \`guest_count\` smallint UNSIGNED NOT NULL, \`status\` enum ('pendiente', 'aprobada', 'rechazada', 'anulada') NOT NULL, \`requested_by\` bigint UNSIGNED NOT NULL, \`requested_at\` datetime(3) NOT NULL, \`resolved_by\` bigint UNSIGNED NULL, \`resolved_at\` datetime(3) NULL, INDEX \`ix_change_request_reservation\` (\`reservation_id\`, \`status\`), INDEX \`ix_change_request_status\` (\`status\`), INDEX \`ix_change_request_type\` (\`room_type_id\`), INDEX \`ix_change_request_room\` (\`room_id\`), INDEX \`ix_change_request_requester\` (\`requested_by\`), INDEX \`ix_change_request_resolver\` (\`resolved_by\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_change_request_dates\` CHECK (\`departure_on\` > \`arrival_on\`), CONSTRAINT \`chk_change_request_guests\` CHECK (\`guest_count\` > 0), ${[
        foreignKey('fk_change_request_reservation', 'reservation_id', 'reservation'),
        foreignKey('fk_change_request_room_type', 'room_type_id', 'room_type'),
        foreignKey('fk_change_request_room', 'room_id', 'room'),
        foreignKey('fk_change_request_requester', 'requested_by', 'staff_user'),
        foreignKey('fk_change_request_resolver', 'resolved_by', 'staff_user'),
      ].join(', ')}) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`reservation_change_request\``);
    await queryRunner.query(`ALTER TABLE \`waitlist_request\` DROP FOREIGN KEY \`fk_waitlist_original\``);
    await queryRunner.query(
      `ALTER TABLE \`waitlist_request\` DROP INDEX \`ix_waitlist_original\`, DROP COLUMN \`original_reservation_id\``,
    );
    await queryRunner.query(`ALTER TABLE \`reservation\` DROP COLUMN \`cancellation_reason\``);
  }
}
