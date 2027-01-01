import { Module } from '@nestjs/common';
import { HOTEL_CALENDAR_PORT } from '../../application/ports/out/hotel-calendar.port';
import { INVENTORY_PORT } from '../../application/ports/out/inventory.port';
import { STAY_TRANSITION_PORT } from '../../application/ports/out/stay-transition.port';
import { ChangeStayStateUseCase } from '../../application/use-cases/change-stay-state.use-case';
import { InventoryService } from '../../application/use-cases/inventory.service';
import { RoomBlocksController } from '../../interfaces/http/inventory/room-blocks.controller';
import { RoomTypesController } from '../../interfaces/http/inventory/room-types.controller';
import { RoomsController } from '../../interfaces/http/inventory/rooms.controller';
import { StayTransitionAdapter } from '../adapters/domain/stay-transition.adapter';
import { HotelCalendarAdapter } from '../adapters/time/hotel-calendar.adapter';
import { TypeOrmInventoryRepository } from '../persistence/typeorm/inventory.repository';

@Module({
  controllers: [RoomTypesController, RoomsController, RoomBlocksController],
  providers: [
    InventoryService,
    ChangeStayStateUseCase,
    { provide: STAY_TRANSITION_PORT, useClass: StayTransitionAdapter },
    { provide: INVENTORY_PORT, useClass: TypeOrmInventoryRepository },
    { provide: HOTEL_CALENDAR_PORT, useClass: HotelCalendarAdapter },
  ],
  exports: [ChangeStayStateUseCase],
})
export class InventoryModule {}
