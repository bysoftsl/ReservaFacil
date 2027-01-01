import { MigrationInterface, QueryRunner } from 'typeorm';

export class PaymentMovements1798846600000 implements MigrationInterface {
  name = 'PaymentMovements1798846600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE \`payment_movement\` (\`id\` bigint UNSIGNED NOT NULL AUTO_INCREMENT, \`reservation_id\` bigint UNSIGNED NOT NULL, \`type\` enum ('anticipo', 'pago_parcial', 'pago_completo', 'reembolso') NOT NULL, \`amount_usd\` decimal(13,2) NOT NULL, \`method\` enum ('efectivo', 'tarjeta', 'transferencia', 'otro') NOT NULL, \`reference\` varchar(100) NULL, \`reason\` varchar(500) NULL, \`recorded_by\` bigint UNSIGNED NOT NULL, \`recorded_at\` datetime(3) NOT NULL, INDEX \`ix_movement_reservation\` (\`reservation_id\`), INDEX \`ix_movement_recorder\` (\`recorded_by\`), PRIMARY KEY (\`id\`), CONSTRAINT \`chk_movement_amount\` CHECK (\`amount_usd\` > 0), CONSTRAINT \`chk_movement_refund\` CHECK (\`type\` <> 'reembolso' OR \`reason\` IS NOT NULL), CONSTRAINT \`fk_movement_reservation\` FOREIGN KEY (\`reservation_id\`) REFERENCES \`reservation\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT, CONSTRAINT \`fk_movement_recorder\` FOREIGN KEY (\`recorded_by\`) REFERENCES \`staff_user\`(\`id\`) ON DELETE RESTRICT ON UPDATE RESTRICT) ENGINE=InnoDB`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE \`payment_movement\``);
  }
}
