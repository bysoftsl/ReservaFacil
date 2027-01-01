import { Body, Controller, Get, Param, Patch, Post, Query, Res } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { PricingRulesService } from '../../../application/use-cases/pricing-rules.service';
import { Audited } from '../../../infrastructure/audit/audited.decorator';
import { Roles } from '../../../infrastructure/auth/auth.decorators';
import { IdParamsDto } from '../id.dto';
import { InventoryPageDto, readPage, toPage } from '../inventory/inventory-page.dto';
import { CreatePricingRuleDto, toRuleChange, UpdatePricingRuleDto } from './pricing-rule.dto';
import { Contract } from '../openapi/contract.decorator';

@Controller('impuestos-y-cargos')
@Roles('administrador')
export class PricingRulesController {
  constructor(private readonly rules: PricingRulesService) {}

  @Get()
  @Contract('Lista los impuestos y cargos', { 200: 'PaginaImpuestosYCargos' })
  async list(@Query() query: InventoryPageDto) {
    return toPage(await this.rules.list(readPage(query, 'pricing-rules')), query.limit, 'pricing-rules');
  }

  @Get(':id')
  @Contract('Consulta un impuesto o cargo', { 200: 'ImpuestoOCargo' })
  get(@Param() { id }: IdParamsDto) {
    return this.rules.get(id);
  }

  @Post()
  @Contract('Crea un impuesto o cargo', { 201: 'ImpuestoOCargo' }, { errors: [409, 422] })
  @Audited({ action: 'crear_impuesto_o_cargo', resource: 'impuesto_o_cargo' })
  async create(@Body() body: CreatePricingRuleDto, @Res({ passthrough: true }) response: ServerResponse) {
    const rule = await this.rules.create(body);
    response.setHeader('Location', `/api/v1/impuestos-y-cargos/${rule.id}`);
    return rule;
  }

  @Patch(':id')
  @Contract('Modifica un impuesto o cargo', { 200: 'ImpuestoOCargo' }, { errors: [409, 422] })
  @Audited({ action: 'modificar_impuesto_o_cargo', resource: 'impuesto_o_cargo', fields: true })
  update(@Param() { id }: IdParamsDto, @Body() body: UpdatePricingRuleDto) {
    return this.rules.update(id, toRuleChange(body));
  }
}
