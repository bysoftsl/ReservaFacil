import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { INVENTORY_PORT, INVENTORY_TEST_WRITES } from '../../application/ports/out/inventory.port';
import { STAY_TRANSITION_PORT } from '../../application/ports/out/stay-transition.port';
import { ChangeStayStateUseCase } from '../../application/use-cases/change-stay-state.use-case';
import { InventoryService } from '../../application/use-cases/inventory.service';
import { RoomBlocksController } from '../../interfaces/http/inventory/room-blocks.controller';
import { RoomTypesController } from '../../interfaces/http/inventory/room-types.controller';
import { RoomsController } from '../../interfaces/http/inventory/rooms.controller';
import { StayTransitionAdapter } from '../adapters/domain/stay-transition.adapter';
import { TypeOrmInventoryRepository } from '../persistence/typeorm/inventory.repository';

export function allowInventoryTestWrites(config: ConfigService): boolean {
  const value = config.get<string>('INVENTORY_TEST_WRITES') ?? 'false';
  if (value !== 'true' && value !== 'false') throw new Error('INVENTORY_TEST_WRITES must be true or false.');
  if (value === 'true' && config.get<string>('NODE_ENV') !== 'test') {
    throw new Error('INVENTORY_TEST_WRITES=true is only allowed with NODE_ENV=test; RF-065 is not implemented.');
  }
  return value === 'true';
}

@Module({
  controllers: [RoomTypesController, RoomsController, RoomBlocksController],
  providers: [
    InventoryService,
    ChangeStayStateUseCase,
    { provide: STAY_TRANSITION_PORT, useClass: StayTransitionAdapter },
    { provide: INVENTORY_PORT, useClass: TypeOrmInventoryRepository },
    {
      provide: INVENTORY_TEST_WRITES,
      inject: [ConfigService],
      useFactory: allowInventoryTestWrites,
    },
  ],
  exports: [ChangeStayStateUseCase],
})
export class InventoryModule {}
