import { Module } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { ROOM_RATES_PORT } from '../../application/ports/out/room-rates.port';
import { RoomRatesService } from '../../application/use-cases/room-rates.service';
import { RoomRatesController } from '../../interfaces/http/pricing/room-rates.controller';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { TypeOrmRoomRatesRepository } from '../persistence/typeorm/room-rates.repository';

@Module({
  controllers: [RoomRatesController],
  providers: [
    RoomRatesService,
    { provide: ROOM_RATES_PORT, useClass: TypeOrmRoomRatesRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
  exports: [RoomRatesService],
})
export class PricingModule {}
