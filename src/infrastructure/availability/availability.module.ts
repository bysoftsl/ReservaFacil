import { Module } from '@nestjs/common';
import { AVAILABILITY_PORT } from '../../application/ports/out/availability.port';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { AvailabilityService } from '../../application/use-cases/availability.service';
import { AvailabilityController } from '../../interfaces/http/availability/availability.controller';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { TypeOrmAvailabilityRepository } from '../persistence/typeorm/availability.repository';
import { PricingModule } from '../pricing/pricing.module';

@Module({
  imports: [PricingModule],
  controllers: [AvailabilityController],
  providers: [
    AvailabilityService,
    { provide: AVAILABILITY_PORT, useClass: TypeOrmAvailabilityRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
})
export class AvailabilityModule {}
