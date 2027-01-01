import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import type { RoomBlockData } from '../../../application/ports/out/inventory.port';
import { InventoryService } from '../../../application/use-cases/inventory.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { CurrentStaff, Roles } from '../../../infrastructure/auth/auth.decorators';
import type { AuthenticatedStaff } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from './inventory-page.dto';
import { CreateRoomBlockDto } from './room-block.dto';
import { CreateRoomDto, UpdateRoomDto, UpdateRoomStateDto } from './room.dto';

@Controller('habitaciones')
@Roles('administrador')
export class RoomsController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Roles('administrador', 'recepcionista')
  async list(@Query() query: InventoryPageDto) {
    const rows = await this.inventory.listRooms(readPage(query, 'rooms'));
    return toPage(rows, query.limit, 'rooms');
  }

  @Get(':id')
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto) {
    return this.inventory.getRoom(id);
  }

  @Post()
  @Audited({ action: 'crear_habitacion', resource: 'habitacion' })
  async create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: CreateRoomDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const room = await this.inventory.createRoom(staff.role, body);
    response.setHeader('Location', `/api/v1/habitaciones/${room.id}`);
    return room;
  }

  @Patch(':id')
  @Audited({ action: 'modificar_habitacion', resource: 'habitacion', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateRoomDto) {
    return this.inventory.updateRoom(id, body);
  }

  @Post(':id/desactivar')
  @Audited({ action: 'desactivar_habitacion', resource: 'habitacion' })
  @HttpCode(200)
  deactivate(@Param() { id }: IdParamsDto) {
    return this.inventory.updateRoom(id, { active: false });
  }

  @Patch(':id/estado-operativo')
  @Audited({ action: 'cambiar_estado_habitacion', resource: 'habitacion' })
  @Roles('administrador', 'recepcionista')
  changeState(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: UpdateRoomStateDto,
  ) {
    return this.inventory.changeRoomState(id, staff.role, body.operationalState);
  }

  @Post(':id/bloqueos')
  @Audited<RoomBlockData>({
    action: 'crear_bloqueo',
    resource: 'habitacion',
    describe: ({ id }) => [{ action: 'crear_bloqueo', resourceType: 'bloqueo', resourceId: id }],
  })
  async createBlock(
    @Param() { id }: IdParamsDto,
    @Body() body: CreateRoomBlockDto,
    @Res({ passthrough: true }) response: ServerResponse,
  ) {
    const block = await this.inventory.createBlock(id, body);
    response.setHeader('Location', `/api/v1/bloqueos/${block.id}`);
    return block;
  }
}
