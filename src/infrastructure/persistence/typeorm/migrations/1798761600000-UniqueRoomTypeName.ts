import { MigrationInterface, QueryRunner } from 'typeorm';

export class UniqueRoomTypeName1798761600000 implements MigrationInterface {
  name = 'UniqueRoomTypeName1798761600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE UNIQUE INDEX \`uq_room_type_name\` ON \`room_type\` (\`name\`)`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX \`uq_room_type_name\` ON \`room_type\``);
  }
}
