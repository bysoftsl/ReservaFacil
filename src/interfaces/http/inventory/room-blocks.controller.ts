import { Body, Controller, Delete, Get, HttpCode, Param, Patch } from '@nestjs/common';
import { InventoryService } from '../../../application/use-cases/inventory.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { UpdateRoomBlockDto } from './room-block.dto';

@Controller('bloqueos')
@Roles('administrador')
export class RoomBlocksController {
  constructor(private readonly inventory: InventoryService) {}

  @Get(':id')
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto) {
    return this.inventory.getBlock(id);
  }

  @Patch(':id')
  @Audited({ action: 'modificar_bloqueo', resource: 'bloqueo', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateRoomBlockDto) {
    return this.inventory.updateBlock(id, body);
  }

  @Delete(':id')
  @Audited({ action: 'liberar_bloqueo', resource: 'bloqueo' })
  @HttpCode(204)
  release(@Param() { id }: IdParamsDto) {
    return this.inventory.releaseBlock(id);
  }
}
