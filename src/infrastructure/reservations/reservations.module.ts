import { Module } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { RESERVATIONS_PORT } from '../../application/ports/out/reservations.port';
import { ReservationChangesService } from '../../application/use-cases/reservation-changes.service';
import { ReservationsService } from '../../application/use-cases/reservations.service';
import { StaysService } from '../../application/use-cases/stays.service';
import { ReservationChangesController } from '../../interfaces/http/reservations/reservation-changes.controller';
import { ReservationsController } from '../../interfaces/http/reservations/reservations.controller';
import { StaysController } from '../../interfaces/http/reservations/stays.controller';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { InventoryModule } from '../inventory/inventory.module';
import { TypeOrmReservationsRepository } from '../persistence/typeorm/reservations.repository';

@Module({
  imports: [InventoryModule],
  controllers: [ReservationsController, ReservationChangesController, StaysController],
  providers: [
    ReservationsService,
    ReservationChangesService,
    StaysService,
    { provide: RESERVATIONS_PORT, useClass: TypeOrmReservationsRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
})
export class ReservationsModule {}
