import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppController } from './app.controller';
import { AuditInterceptor } from './infrastructure/audit/audit.interceptor';
import { AuditModule } from './infrastructure/audit/audit.module';
import { parseAuthConfig } from './infrastructure/auth/auth-config';
import { AuthModule } from './infrastructure/auth/auth.module';
import { AvailabilityModule } from './infrastructure/availability/availability.module';
import { InventoryModule } from './infrastructure/inventory/inventory.module';
import { createDataSourceOptions } from './infrastructure/persistence/typeorm/data-source-options';
import { parseDatabaseConfig } from './infrastructure/persistence/typeorm/database-config';
import { PricingModule } from './infrastructure/pricing/pricing.module';
import { ReservationsModule } from './infrastructure/reservations/reservations.module';
import { ProblemDetailsFilter } from './interfaces/http/problem-details.filter';
import { RequestIdInterceptor } from './interfaces/http/request-id.interceptor';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate(env: Record<string, unknown>): Record<string, unknown> {
        const rawPort = env.PORT ?? '3000';
        const port = typeof rawPort === 'string' && /^\d+$/.test(rawPort) ? Number(rawPort) : NaN;

        if (!Number.isInteger(port) || port < 1 || port > 65_535) {
          throw new Error('PORT must be an integer between 1 and 65535.');
        }

        const database = parseDatabaseConfig(env);
        const auth = parseAuthConfig(env);

        return {
          ...env,
          PORT: port,
          DB_TYPE: database.type,
          DB_PORT: database.port,
          JWT_EXPIRES_IN: auth.jwtExpiresInSeconds,
        };
      },
    }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createDataSourceOptions({
          type: config.getOrThrow<'mysql' | 'mariadb'>('DB_TYPE'),
          host: config.getOrThrow<string>('DB_HOST'),
          port: config.getOrThrow<number>('DB_PORT'),
          username: config.getOrThrow<string>('DB_USER'),
          password: config.getOrThrow<string>('DB_PASSWORD'),
          database: config.getOrThrow<string>('DB_NAME'),
        }),
    }),
    AuditModule,
    AuthModule,
    InventoryModule,
    PricingModule,
    AvailabilityModule,
    ReservationsModule,
  ],
  controllers: [AppController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
    { provide: APP_INTERCEPTOR, useClass: RequestIdInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
