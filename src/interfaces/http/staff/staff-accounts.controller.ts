import { Body, Controller, Get, HttpCode, Param, Patch, Post, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { StaffAccountsService } from '../../../application/use-cases/staff-accounts.service';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { CreateStaffAccountDto, UpdateStaffAccountDto } from './staff-account.dto';

@Controller('usuarios')
@Roles('administrador')
export class StaffAccountsController {
  constructor(private readonly accounts: StaffAccountsService) {}

  @Get(':id')
  get(@Param() { id }: IdParamsDto) {
    return this.accounts.get(id);
  }

  @Post()
  async create(@Body() body: CreateStaffAccountDto, @Res({ passthrough: true }) response: ServerResponse) {
    const account = await this.accounts.create(body);
    response.setHeader('Location', `/api/v1/usuarios/${account.id}`);
    return account;
  }

  @Patch(':id')
  update(@Param() { id }: IdParamsDto, @Body() body: UpdateStaffAccountDto) {
    return this.accounts.update(id, body);
  }

  @Post(':id/desactivar')
  @HttpCode(204)
  deactivate(@Param() { id }: IdParamsDto) {
    return this.accounts.deactivate(id);
  }
}
