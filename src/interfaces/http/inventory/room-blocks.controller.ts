import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Query } from '@nestjs/common';
import { InventoryService } from '../../../application/use-cases/inventory.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { readPage, toPage } from './inventory-page.dto';
import { RoomBlockListDto, UpdateRoomBlockDto } from './room-block.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller('bloqueos')
@Roles('administrador')
export class RoomBlocksController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Contract(
    'Lista los bloqueos',
    { 200: 'PaginaBloqueos' },
    {
      description:
        '`vigente` incluye los que aún no han empezado; `cerrado`, los liberados y los terminados. Sin `status`, todos.',
    },
  )
  @Roles('administrador', 'recepcionista')
  async list(@Query() query: RoomBlockListDto) {
    const { roomId, status } = query;
    const collection = `blocks:${roomId ?? ''}:${status ?? ''}`;
    const rows = await this.inventory.listBlocks({ ...readPage(query, collection), roomId, status });
    return toPage(rows, query.limit, collection);
  }

  @Get(':id')
  @Contract('Consulta un bloqueo', { 200: 'Bloqueo' })
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto) {
    return this.inventory.getBlock(id);
  }

  @Patch(':id')
  @Contract('Modifica un bloqueo', { 200: 'Bloqueo' }, { errors: [409, 422] })
  @Audited({ action: 'modificar_bloqueo', resource: 'bloqueo', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateRoomBlockDto) {
    return this.inventory.updateBlock(id, body);
  }

  @Delete(':id')
  @Contract('Libera un bloqueo y conserva su historial', { 204: null })
  @Audited({ action: 'liberar_bloqueo', resource: 'bloqueo' })
  @HttpCode(204)
  release(@Param() { id }: IdParamsDto) {
    return this.inventory.releaseBlock(id);
  }
}
