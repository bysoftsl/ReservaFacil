import { MigrationInterface, QueryRunner } from 'typeorm';

export class Inventory1795886494701 implements MigrationInterface {
  name = 'Inventory1795886494701';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`room_type\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`name\` varchar(100) NOT NULL, \`description\` text NULL, \`max_capacity\` smallint UNSIGNED NOT NULL, \`active\` tinyint NOT NULL DEFAULT 1, PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`room\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`number\` varchar(32) NOT NULL, \`room_type_id\` bigint UNSIGNED NOT NULL, \`capacity\` smallint UNSIGNED NOT NULL, \`location\` varchar(100) NOT NULL, \`description\` text NULL, \`active\` tinyint NOT NULL DEFAULT 1, \`operational_state\` enum ('lista_para_ocupar', 'ocupada', 'pendiente_de_limpieza', 'en_limpieza', 'fuera_de_servicio_o_mantenimiento') NOT NULL, INDEX \`ix_room_type_active\` (\`room_type_id\`, \`active\`), UNIQUE INDEX \`uq_room_number\` (\`number\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`room_block\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`room_id\` bigint UNSIGNED NOT NULL, \`starts_on\` date NOT NULL, \`ends_on\` date NULL, \`released_at\` datetime(3) NULL, INDEX \`ix_room_block_interval\` (\`room_id\`, \`released_at\`, \`starts_on\`, \`ends_on\`), PRIMARY KEY (\`id\`)) ENGINE=InnoDB`,
    );
    // The MySQL driver omits @Check metadata when generating migrations.
    await queryRunner.query(
      `ALTER TABLE \`room_type\` ADD CONSTRAINT \`chk_room_type_capacity\` CHECK (\`max_capacity\` > 0)`,
    );
    await queryRunner.query(`ALTER TABLE \`room\` ADD CONSTRAINT \`chk_room_capacity\` CHECK (\`capacity\` > 0)`);
    await queryRunner.query(
      `ALTER TABLE \`room_block\` ADD CONSTRAINT \`chk_room_block_interval\` CHECK (\`ends_on\` IS NULL OR \`ends_on\` > \`starts_on\`)`,
    );
    await queryRunner.query(
      `ALTER TABLE \`room\` ADD CONSTRAINT \`fk_room_room_type\` FOREIGN KEY (\`room_type_id\`) REFERENCES \`room_type\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
    await queryRunner.query(
      `ALTER TABLE \`room_block\` ADD CONSTRAINT \`fk_room_block_room\` FOREIGN KEY (\`room_id\`) REFERENCES \`room\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`room_block\` DROP FOREIGN KEY \`fk_room_block_room\``);
    await queryRunner.query(`ALTER TABLE \`room\` DROP FOREIGN KEY \`fk_room_room_type\``);
    await queryRunner.query(`DROP INDEX \`ix_room_block_interval\` ON \`room_block\``);
    await queryRunner.query(`DROP TABLE \`room_block\``);
    await queryRunner.query(`DROP INDEX \`uq_room_number\` ON \`room\``);
    await queryRunner.query(`DROP INDEX \`ix_room_type_active\` ON \`room\``);
    await queryRunner.query(`DROP TABLE \`room\``);
    await queryRunner.query(`DROP TABLE \`room_type\``);
  }
}
