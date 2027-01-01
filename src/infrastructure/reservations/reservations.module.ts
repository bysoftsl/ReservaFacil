import { Module } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { NOTICES_PORT } from '../../application/ports/out/notices.port';
import { RESERVATIONS_PORT } from '../../application/ports/out/reservations.port';
import { MovementsService } from '../../application/use-cases/movements.service';
import { NoticesService } from '../../application/use-cases/notices.service';
import { ReservationChangesService } from '../../application/use-cases/reservation-changes.service';
import { ReservationsService } from '../../application/use-cases/reservations.service';
import { StaysService } from '../../application/use-cases/stays.service';
import { WaitlistService } from '../../application/use-cases/waitlist.service';
import { NoticesController } from '../../interfaces/http/notices/notices.controller';
import { MovementsController } from '../../interfaces/http/reservations/movements.controller';
import { ReservationChangesController } from '../../interfaces/http/reservations/reservation-changes.controller';
import { ReservationsController } from '../../interfaces/http/reservations/reservations.controller';
import { StaysController } from '../../interfaces/http/reservations/stays.controller';
import { WaitlistController } from '../../interfaces/http/reservations/waitlist.controller';
import { NoticesJob } from '../../interfaces/jobs/notices.job';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { InventoryModule } from '../inventory/inventory.module';
import { TypeOrmNoticesRepository } from '../persistence/typeorm/notices.repository';
import { TypeOrmReservationsRepository } from '../persistence/typeorm/reservations.repository';

@Module({
  imports: [InventoryModule],
  controllers: [
    ReservationsController,
    ReservationChangesController,
    StaysController,
    MovementsController,
    WaitlistController,
    NoticesController,
  ],
  providers: [
    ReservationsService,
    ReservationChangesService,
    StaysService,
    MovementsService,
    WaitlistService,
    NoticesService,
    NoticesJob,
    { provide: NOTICES_PORT, useClass: TypeOrmNoticesRepository },
    { provide: RESERVATIONS_PORT, useClass: TypeOrmReservationsRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
})
export class ReservationsModule {}
