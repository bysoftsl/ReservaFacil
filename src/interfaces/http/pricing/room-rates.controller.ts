import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import type { RoomRateData } from '../../../application/ports/out/room-rates.port';
import { RoomRatesService } from '../../../application/use-cases/room-rates.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import {
  CreateRoomRateDto,
  CreateRoomRateRangeDto,
  readAfter,
  RoomRateListDto,
  toRatePage,
  toRateResponse,
  UpdateRoomRateDto,
} from './room-rate.dto';

const AuditedRates = () =>
  Audited<RoomRateData[]>({
    action: 'crear_tarifa',
    resource: 'tarifa',
    describe: (created) => [
      {
        action: 'crear_tarifa',
        resourceType: 'tarifa',
        resourceId: created.length === 1 ? created[0].id : null,
        recordCount: created.length,
      },
    ],
  });

@Controller('tarifas')
@Roles('administrador')
export class RoomRatesController {
  constructor(private readonly rates: RoomRatesService) {}

  @Get()
  @Roles('administrador', 'recepcionista')
  async list(@Query() query: RoomRateListDto) {
    const { roomTypeId, from, to, limit } = query;
    const rows = await this.rates.list({ roomTypeId, from, to, after: readAfter(query), limit: limit + 1 });
    return toRatePage(rows, query);
  }

  @Get(':id')
  @Roles('administrador', 'recepcionista')
  async get(@Param() { id }: IdParamsDto) {
    return toRateResponse(await this.rates.get(id));
  }

  @Post()
  @AuditedRates()
  async create(@Body() body: CreateRoomRateDto, @Res({ passthrough: true }) response: ServerResponse) {
    const rate = await this.rates.create(body);
    response.setHeader('Location', `/api/v1/tarifas/${rate.id}`);
    return toRateResponse(rate);
  }

  @Post('rango')
  @AuditedRates()
  async createRange(@Body() body: CreateRoomRateRangeDto, @Res({ passthrough: true }) response: ServerResponse) {
    const rates = await this.rates.createRange(body);
    const { roomTypeId, startsOn, endsOn } = body;
    response.setHeader('Location', `/api/v1/tarifas?roomTypeId=${roomTypeId}&from=${startsOn}&to=${endsOn}`);
    return { items: rates.map(toRateResponse) };
  }

  @Patch(':id')
  @Audited({ action: 'modificar_tarifa', resource: 'tarifa', fields: true })
  async update(@Param() { id }: IdParamsDto, @Body() { amountUsd }: UpdateRoomRateDto) {
    return toRateResponse(await this.rates.updateAmount(id, amountUsd));
  }
}
