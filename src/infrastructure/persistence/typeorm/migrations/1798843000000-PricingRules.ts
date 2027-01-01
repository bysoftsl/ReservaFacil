import { MigrationInterface, QueryRunner } from 'typeorm';

const foreignKey = (name: string, column: string, table: string) =>
  `CONSTRAINT \`${name}\` FOREIGN KEY (\`${column}\`) REFERENCES \`${table}\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT`;

export class PricingRules1798843000000 implements MigrationInterface {
  name = 'PricingRules1798843000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`reservation\` ADD \`total_usd\` decimal(19,2) NULL`);
    // Reservations made before there were taxes and charges keep their base amount as total (PA-007).
    await queryRunner.query(`UPDATE \`reservation\` SET \`total_usd\` = \`base_amount_usd\``);
    await queryRunner.query(`ALTER TABLE \`reservation\` MODIFY \`total_usd\` decimal(19,2) NOT NULL`);
    await queryRunner.query(
      `CREATE TABLE \`pricing_rule\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`kind\` enum ('impuesto', 'cargo') NOT NULL, \`name\` varchar(100) NOT NULL, \`mode\` enum ('porcentaje', 'fijo_por_estancia', 'fijo_por_noche') NOT NULL, \`value\` decimal(19,6) NOT NULL, \`applies_to_charges\` tinyint NOT NULL, \`active\` tinyint NOT NULL DEFAULT 1, UNIQUE INDEX \`uq_pricing_rule_name\` (\`name\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_pricing_rule_value\` CHECK (\`value\` > 0 AND (\`mode\` <> 'porcentaje' OR \`value\` <= 100)), CONSTRAINT \`chk_pricing_rule_charges\` CHECK (\`applies_to_charges\` = 0 OR (\`kind\` = 'impuesto' AND \`mode\` = 'porcentaje'))) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`reservation_price\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`reservation_id\` bigint UNSIGNED NOT NULL, \`version\` int UNSIGNED NOT NULL, \`created_at\` datetime(3) NOT NULL, \`base_amount_usd\` decimal(15,2) NOT NULL, \`total_usd\` decimal(19,2) NOT NULL, UNIQUE INDEX \`uq_reservation_price_version\` (\`reservation_id\`, \`version\`), PRIMARY KEY (\`id\`), ${foreignKey('fk_reservation_price_reservation', 'reservation_id', 'reservation')}) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `CREATE TABLE \`reservation_price_line\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`price_id\` bigint UNSIGNED NOT NULL, \`position\` smallint UNSIGNED NOT NULL, \`kind\` enum ('noche', 'cargo', 'impuesto') NOT NULL, \`amount_usd\` decimal(19,2) NOT NULL, \`night\` date NULL, \`rule_id\` bigint UNSIGNED NULL, \`name\` varchar(100) NULL, \`mode\` enum ('porcentaje', 'fijo_por_estancia', 'fijo_por_noche') NULL, \`value\` decimal(19,6) NULL, \`applies_to_charges\` tinyint NULL, UNIQUE INDEX \`uq_price_line_position\` (\`price_id\`, \`position\`), INDEX \`ix_price_line_rule\` (\`rule_id\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_price_line_kind\` CHECK ((\`kind\` = 'noche' AND \`night\` IS NOT NULL AND \`rule_id\` IS NULL) OR (\`kind\` <> 'noche' AND \`night\` IS NULL AND \`rule_id\` IS NOT NULL AND \`name\` IS NOT NULL AND \`mode\` IS NOT NULL AND \`value\` IS NOT NULL AND \`applies_to_charges\` IS NOT NULL)), ${foreignKey('fk_price_line_price', 'price_id', 'reservation_price')}, ${foreignKey('fk_price_line_rule', 'rule_id', 'pricing_rule')}) ENGINE=InnoDB`,
    );
    await queryRunner.query(
      `INSERT INTO \`reservation_price\` (\`reservation_id\`, \`version\`, \`created_at\`, \`base_amount_usd\`, \`total_usd\`) SELECT \`id\`, 1, UTC_TIMESTAMP(3), \`base_amount_usd\`, \`total_usd\` FROM \`reservation\``,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`reservation_price_line\``);
    await queryRunner.query(`DROP TABLE \`reservation_price\``);
    await queryRunner.query(`DROP TABLE \`pricing_rule\``);
    await queryRunner.query(`ALTER TABLE \`reservation\` DROP COLUMN \`total_usd\``);
  }
}
