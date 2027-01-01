import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { StaffAccountsService } from '../../../application/use-cases/staff-accounts.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { CreateStaffAccountDto, UpdateStaffAccountDto } from './staff-account.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller('usuarios')
@Roles('administrador')
export class StaffAccountsController {
  constructor(private readonly accounts: StaffAccountsService) {}

  @Get()
  @Contract('Lista las cuentas', { 200: 'PaginaUsuarios' })
  async list(@Query() query: InventoryPageDto) {
    return toPage(await this.accounts.list(readPage(query, 'accounts')), query.limit, 'accounts');
  }

  @Get(':id')
  @Contract('Consulta una cuenta', { 200: 'Usuario' })
  get(@Param() { id }: IdParamsDto) {
    return this.accounts.get(id);
  }

  @Post()
  @Contract('Crea una cuenta', { 201: 'Usuario' }, { errors: [409] })
  @Audited({ action: 'crear_usuario', resource: 'usuario' })
  async create(@Body() body: CreateStaffAccountDto, @Res({ passthrough: true }) response: ServerResponse) {
    const account = await this.accounts.create(body);
    response.setHeader('Location', `/api/v1/usuarios/${account.id}`);
    return account;
  }

  @Patch(':id')
  @Contract('Modifica una cuenta', { 200: 'Usuario' }, { errors: [409] })
  @Audited({ action: 'modificar_usuario', resource: 'usuario', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateStaffAccountDto) {
    return this.accounts.update(id, body);
  }

  @Post(':id/desactivar')
  @Contract('Desactiva una cuenta', { 204: null }, { errors: [409] })
  @Audited({ action: 'desactivar_usuario', resource: 'usuario' })
  @HttpCode(204)
  deactivate(@Param() { id }: IdParamsDto) {
    return this.accounts.deactivate(id);
  }
}
