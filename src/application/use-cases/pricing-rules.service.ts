import { Inject, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { normalizeRuleValue } from '../../domain/pricing/stay-price';
import type { InventoryPageRequest } from '../ports/out/inventory.port';
import { PRICING_RULES_PORT } from '../ports/out/pricing-rules.port';
import type { PricingRuleData, PricingRulesPort } from '../ports/out/pricing-rules.port';

type NewRule = Omit<PricingRuleData, 'id' | 'active' | 'appliesToCharges'> & { appliesToCharges?: boolean };
/** The kind is permanent: a tax that becomes a charge is a different concept. */
export type PricingRuleChange = Partial<Omit<PricingRuleData, 'id' | 'kind'>>;

/** RF-047. Changing the configuration never alters the amounts of the existing reservations (PA-007). */
@Injectable()
export class PricingRulesService {
  constructor(@Inject(PRICING_RULES_PORT) private readonly rules: PricingRulesPort) {}

  async get(id: string): Promise<PricingRuleData> {
    return requireRule(await this.rules.find(id));
  }

  list(page: InventoryPageRequest): Promise<PricingRuleData[]> {
    return this.rules.list(page);
  }

  listActive(): Promise<PricingRuleData[]> {
    return this.rules.listActive();
  }

  async create({ kind, name, mode, value, appliesToCharges = false }: NewRule): Promise<PricingRuleData> {
    return this.rules.create(validateRule({ kind, name, mode, value, appliesToCharges, active: true }));
  }

  async update(id: string, change: PricingRuleChange): Promise<PricingRuleData> {
    const updated = await this.rules.update(id, (current) => {
      if (change.mode !== undefined && change.mode !== current.mode && change.value === undefined) {
        throw new UnprocessableEntityException('Al cambiar la modalidad hay que indicar también el valor.');
      }
      return validateRule({ ...current, ...change });
    });
    return requireRule(updated);
  }
}

function requireRule(rule: PricingRuleData | null): PricingRuleData {
  if (rule === null) throw new NotFoundException('Impuesto o cargo no encontrado.');
  return rule;
}

function validateRule<T extends Omit<PricingRuleData, 'id'>>(rule: T): T {
  const value = normalizeRuleValue(rule.mode, rule.value);
  if (value === null) {
    throw new UnprocessableEntityException(
      rule.mode === 'porcentaje'
        ? 'El porcentaje debe ser mayor que 0 y como máximo 100.'
        : 'El importe debe ser mayor que cero y tener como máximo 2 decimales.',
    );
  }
  if (rule.appliesToCharges && (rule.kind !== 'impuesto' || rule.mode !== 'porcentaje')) {
    throw new UnprocessableEntityException('Solo un impuesto porcentual puede calcularse también sobre los cargos.');
  }
  return { ...rule, value };
}
