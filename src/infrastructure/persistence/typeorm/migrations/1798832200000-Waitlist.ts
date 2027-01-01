import { MigrationInterface, QueryRunner } from 'typeorm';

export class Waitlist1798832200000 implements MigrationInterface {
  name = 'Waitlist1798832200000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // No API has written reservations before this migration, so the mandatory column needs no default.
    await queryRunner.query(`ALTER TABLE \`reservation\` ADD \`base_amount_usd\` decimal(15,2) NOT NULL`);
    await queryRunner.query(
      `CREATE TABLE \`waitlist_request\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`guest_id\` bigint UNSIGNED NOT NULL, \`room_type_id\` bigint UNSIGNED NOT NULL, \`room_id\` bigint UNSIGNED NULL, \`arrival_on\` date NOT NULL, \`departure_on\` date NOT NULL, \`guest_count\` smallint UNSIGNED NOT NULL, \`status\` enum ('en_espera', 'confirmada') NOT NULL, \`requested_at\` datetime(3) NOT NULL, INDEX \`ix_waitlist_guest\` (\`guest_id\`), INDEX \`ix_waitlist_type\` (\`room_type_id\`, \`status\`, \`requested_at\`), INDEX \`ix_waitlist_room\` (\`room_id\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_waitlist_dates\` CHECK (\`departure_on\` > \`arrival_on\`), CONSTRAINT \`chk_waitlist_guests\` CHECK (\`guest_count\` > 0), CONSTRAINT \`fk_waitlist_guest\` FOREIGN KEY (\`guest_id\`) REFERENCES \`guest\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT \`fk_waitlist_room_type\` FOREIGN KEY (\`room_type_id\`) REFERENCES \`room_type\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT \`fk_waitlist_room\` FOREIGN KEY (\`room_id\`) REFERENCES \`room\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`waitlist_request\``);
    await queryRunner.query(`ALTER TABLE \`reservation\` DROP COLUMN \`base_amount_usd\``);
  }
}
