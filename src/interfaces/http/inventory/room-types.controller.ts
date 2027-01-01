import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { InventoryService } from '../../../application/use-cases/inventory.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from './inventory-page.dto';
import { CreateRoomTypeDto, UpdateRoomTypeDto } from './room-type.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller('tipos-habitacion')
@Roles('administrador')
export class RoomTypesController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @Contract('Lista los tipos de habitación', { 200: 'PaginaTiposHabitacion' })
  @Roles('administrador', 'recepcionista')
  async list(@Query() query: InventoryPageDto) {
    const rows = await this.inventory.listRoomTypes(readPage(query, 'room-types'));
    return toPage(rows, query.limit, 'room-types');
  }

  @Get(':id')
  @Contract('Consulta un tipo de habitación', { 200: 'TipoHabitacion' })
  @Roles('administrador', 'recepcionista')
  get(@Param() { id }: IdParamsDto) {
    return this.inventory.getRoomType(id);
  }

  @Post()
  @Contract('Crea un tipo de habitación', { 201: 'TipoHabitacion' }, { errors: [409] })
  @Audited({ action: 'crear_tipo_habitacion', resource: 'tipo_habitacion' })
  async create(@Body() body: CreateRoomTypeDto, @Res({ passthrough: true }) response: ServerResponse) {
    const type = await this.inventory.createRoomType(body);
    response.setHeader('Location', `/api/v1/tipos-habitacion/${type.id}`);
    return type;
  }

  @Patch(':id')
  @Contract('Modifica un tipo de habitación', { 200: 'TipoHabitacion' }, { errors: [409, 422] })
  @Audited({ action: 'modificar_tipo_habitacion', resource: 'tipo_habitacion', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateRoomTypeDto) {
    return this.inventory.updateRoomType(id, body);
  }

  @Post(':id/desactivar')
  @Contract('Desactiva un tipo de habitación', { 200: 'TipoHabitacion' }, { errors: [409] })
  @Audited({ action: 'desactivar_tipo_habitacion', resource: 'tipo_habitacion' })
  @HttpCode(200)
  deactivate(@Param() { id }: IdParamsDto) {
    return this.inventory.updateRoomType(id, { active: false });
  }
}
