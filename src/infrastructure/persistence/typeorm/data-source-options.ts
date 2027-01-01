import { join } from 'node:path';
import type { DataSourceOptions } from 'typeorm';
import type { DatabaseConfig } from './database-config';
import { AuditEvent } from './entities/audit-event.entity';
import { AvailabilityGuard } from './entities/availability-guard.entity';
import { Guest } from './entities/guest.entity';
import { Notice } from './entities/notice.entity';
import { PaymentMovement } from './entities/payment-movement.entity';
import { PricingRuleEntity } from './entities/pricing-rule.entity';
import { ReservationChangeRequest } from './entities/reservation-change-request.entity';
import { ReservationPriceLine } from './entities/reservation-price-line.entity';
import { ReservationPrice } from './entities/reservation-price.entity';
import { Reservation } from './entities/reservation.entity';
import { RoomBlock } from './entities/room-block.entity';
import { RoomRate } from './entities/room-rate.entity';
import { RoomType } from './entities/room-type.entity';
import { Room } from './entities/room.entity';
import { StaffUser } from './entities/staff-user.entity';
import { WaitlistRequest } from './entities/waitlist-request.entity';

export function createDataSourceOptions(database: DatabaseConfig): DataSourceOptions {
  return {
    type: database.type,
    host: database.host,
    port: database.port,
    username: database.username,
    password: database.password,
    database: database.database,
    charset: 'utf8mb4',
    timezone: 'Z',
    // DATE values are hotel calendar dates, not UTC instants.
    dateStrings: ['DATE'],
    synchronize: false,
    entities: [
      StaffUser,
      AvailabilityGuard,
      RoomType,
      Room,
      RoomBlock,
      RoomRate,
      Guest,
      Reservation,
      WaitlistRequest,
      ReservationChangeRequest,
      Notice,
      PricingRuleEntity,
      ReservationPrice,
      ReservationPriceLine,
      PaymentMovement,
      AuditEvent,
    ],
    // Compiled migrations next to this file; the TypeORM CLI and the application both run from dist.
    migrations: [join(__dirname, 'migrations', '*.js')],
  };
}
