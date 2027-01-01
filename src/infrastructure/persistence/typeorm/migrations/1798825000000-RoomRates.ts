import { MigrationInterface, QueryRunner } from 'typeorm';

export class RoomRates1798825000000 implements MigrationInterface {
  name = 'RoomRates1798825000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`room_rate\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`room_type_id\` bigint UNSIGNED NOT NULL, \`night\` date NOT NULL, \`amount_usd\` decimal(13,2) NOT NULL, UNIQUE INDEX \`uq_room_rate_type_night\` (\`room_type_id\`, \`night\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_room_rate_amount\` CHECK (\`amount_usd\` > 0), CONSTRAINT \`fk_room_rate_room_type\` FOREIGN KEY (\`room_type_id\`) REFERENCES \`room_type\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`room_rate\``);
  }
}
