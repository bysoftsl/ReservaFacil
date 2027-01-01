import { Module } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { PRICING_RULES_PORT } from '../../application/ports/out/pricing-rules.port';
import { ROOM_RATES_PORT } from '../../application/ports/out/room-rates.port';
import { PricingRulesService } from '../../application/use-cases/pricing-rules.service';
import { RoomRatesService } from '../../application/use-cases/room-rates.service';
import { PricingRulesController } from '../../interfaces/http/pricing/pricing-rules.controller';
import { RoomRatesController } from '../../interfaces/http/pricing/room-rates.controller';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { TypeOrmPricingRulesRepository } from '../persistence/typeorm/pricing-rules.repository';
import { TypeOrmRoomRatesRepository } from '../persistence/typeorm/room-rates.repository';

@Module({
  controllers: [RoomRatesController, PricingRulesController],
  providers: [
    RoomRatesService,
    PricingRulesService,
    { provide: PRICING_RULES_PORT, useClass: TypeOrmPricingRulesRepository },
    { provide: ROOM_RATES_PORT, useClass: TypeOrmRoomRatesRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
  exports: [RoomRatesService, PricingRulesService],
})
export class PricingModule {}
