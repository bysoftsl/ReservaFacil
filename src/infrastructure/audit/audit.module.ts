import { Global, Module } from '@nestjs/common';
import { AUDIT_PORT } from '../../application/ports/out/audit.port';
import { AuditController } from '../../interfaces/http/audit/audit.controller';
import { TypeOrmAuditRepository } from '../persistence/typeorm/audit.repository';

@Global()
@Module({
  controllers: [AuditController],
  providers: [{ provide: AUDIT_PORT, useClass: TypeOrmAuditRepository }],
  exports: [AUDIT_PORT],
})
export class AuditModule {}
