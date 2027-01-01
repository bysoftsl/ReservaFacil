import { MigrationInterface, QueryRunner } from 'typeorm';

export class StaffSessionVersion1798853800000 implements MigrationInterface {
  name = 'StaffSessionVersion1798853800000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`staff_user\` ADD \`session_version\` int UNSIGNED NOT NULL DEFAULT 1`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE \`staff_user\` DROP COLUMN \`session_version\``);
  }
}
