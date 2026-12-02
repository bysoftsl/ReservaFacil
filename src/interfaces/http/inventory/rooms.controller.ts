import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { InventoryService } from '../../../application/use-cases/inventory.service';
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
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateRoomDto) {
    return this.inventory.updateRoom(id, body);
  }

  @Post(':id/desactivar')
  @HttpCode(200)
  deactivate(@Param() { id }: IdParamsDto) {
    return this.inventory.updateRoom(id, { active: false });
  }

  @Patch(':id/estado-operativo')
  @Roles('administrador', 'recepcionista')
  changeState(
    @Param() { id }: IdParamsDto,
    @CurrentStaff() staff: AuthenticatedStaff,
    @Body() body: UpdateRoomStateDto,
  ) {
    return this.inventory.changeRoomState(id, staff.role, body.operationalState);
  }

  @Post(':id/bloqueos')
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
