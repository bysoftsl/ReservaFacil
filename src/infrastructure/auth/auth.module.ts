import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ACCESS_TOKEN_ISSUER_PORT } from '../../application/ports/out/access-token-issuer.port';
import { PASSWORD_HASHER_PORT } from '../../application/ports/out/password-hasher.port';
import { STAFF_ACCOUNTS_PORT } from '../../application/ports/out/staff-accounts.port';
import { STAFF_CREDENTIALS_PORT } from '../../application/ports/out/staff-credentials.port';
import { LoginUseCase } from '../../application/use-cases/login.use-case';
import { StaffAccountsService } from '../../application/use-cases/staff-accounts.service';
import { StaffAccountsController } from '../../interfaces/http/staff/staff-accounts.controller';
import { AuditedRolesGuard } from '../audit/audited-roles.guard';
import { StaffUser } from '../persistence/typeorm/entities/staff-user.entity';
import { TypeOrmStaffAccountsRepository } from '../persistence/typeorm/staff-accounts.repository';
import { TypeOrmStaffCredentialsRepository } from '../persistence/typeorm/staff-credentials.repository';
import { BcryptPasswordHasher } from '../security/bcrypt-password-hasher.adapter';
import { JwtAccessTokenIssuer } from '../security/jwt-access-token-issuer.adapter';
import { AuthController } from './auth.controller';
import { JwtAuthGuard } from './auth.guards';

@Module({
  imports: [
    TypeOrmModule.forFeature([StaffUser]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      // JWT_SECRET and JWT_EXPIRES_IN (already in seconds) are validated at startup by AppModule.
      useFactory: (config: ConfigService) => ({
        secret: config.getOrThrow<string>('JWT_SECRET'),
        signOptions: { algorithm: 'HS256', expiresIn: config.getOrThrow<number>('JWT_EXPIRES_IN') },
        verifyOptions: { algorithms: ['HS256'] },
      }),
    }),
  ],
  controllers: [AuthController, StaffAccountsController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: AuditedRolesGuard },
    LoginUseCase,
    StaffAccountsService,
    { provide: STAFF_ACCOUNTS_PORT, useClass: TypeOrmStaffAccountsRepository },
    { provide: STAFF_CREDENTIALS_PORT, useClass: TypeOrmStaffCredentialsRepository },
    { provide: PASSWORD_HASHER_PORT, useClass: BcryptPasswordHasher },
    { provide: ACCESS_TOKEN_ISSUER_PORT, useClass: JwtAccessTokenIssuer },
  ],
})
export class AuthModule {}
