import { MigrationInterface, QueryRunner } from 'typeorm';

export class Reservations1798828600000 implements MigrationInterface {
  name = 'Reservations1798828600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`guest\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`full_name\` varchar(200) NOT NULL, \`identity_document\` varchar(50) NOT NULL, \`phone\` varchar(32) NULL, \`email\` varchar(254) NULL, \`notes\` text NULL, PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`reservation\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`guest_id\` bigint UNSIGNED NOT NULL, \`room_type_id\` bigint UNSIGNED NOT NULL, \`room_id\` bigint UNSIGNED NULL, \`arrival_on\` date NOT NULL, \`departure_on\` date NOT NULL, \`guest_count\` smallint UNSIGNED NOT NULL, \`status\` enum ('confirmada', 'en_estancia', 'finalizada', 'no_se_presento', 'cancelada') NOT NULL, \`checked_in_at\` datetime(3) NULL, \`checked_out_at\` datetime(3) NULL, INDEX \`ix_reservation_guest\` (\`guest_id\`), INDEX \`ix_reservation_type\` (\`room_type_id\`, \`status\`, \`departure_on\`), INDEX \`ix_reservation_dates\` (\`status\`, \`arrival_on\`, \`departure_on\`), INDEX \`ix_reservation_room\` (\`room_id\`, \`status\`, \`arrival_on\`, \`departure_on\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_reservation_dates\` CHECK (\`departure_on\` > \`arrival_on\`), CONSTRAINT \`chk_reservation_guests\` CHECK (\`guest_count\` > 0), CONSTRAINT \`fk_reservation_guest\` FOREIGN KEY (\`guest_id\`) REFERENCES \`guest\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT \`fk_reservation_room_type\` FOREIGN KEY (\`room_type_id\`) REFERENCES \`room_type\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT \`fk_reservation_room\` FOREIGN KEY (\`room_id\`) REFERENCES \`room\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`reservation\``);
    await queryRunner.query(`DROP TABLE \`guest\``);
  }
}
