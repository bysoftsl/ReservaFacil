import { beforeEach, describe, expect, it } from '@jest/globals';
import type { HttpException } from '@nestjs/common';
import type { PricingRuleData, PricingRulesPort } from '../ports/out/pricing-rules.port';
import { PricingRulesService } from './pricing-rules.service';

const tax = { kind: 'impuesto', name: 'Impuesto', mode: 'porcentaje', value: '12.50' } as const;
const charge = { kind: 'cargo', name: 'Limpieza', mode: 'fijo_por_estancia', value: '5' } as const;

describe('PricingRulesService', () => {
  let rows: PricingRuleData[];
  let service: PricingRulesService;

  beforeEach(() => {
    rows = [];
    const port: PricingRulesPort = {
      find: async (id) => rows.find((row) => row.id === id) ?? null,
      list: async () => rows,
      listActive: async () => rows.filter(({ active }) => active),
      create: async (data) => {
        rows.push({ ...data, id: String(rows.length + 1) });
        return rows[rows.length - 1];
      },
      update: async (id, change) => {
        const index = rows.findIndex((row) => row.id === id);
        return index < 0 ? null : (rows[index] = change(rows[index]));
      },
    };
    service = new PricingRulesService(port);
  });

  async function expectRejection(operation: Promise<unknown>, status: number): Promise<void> {
    const before = structuredClone(rows);
    const error = await operation.then(
      () => undefined,
      (reason: unknown) => reason as HttpException,
    );
    expect(error?.getStatus()).toBe(status);
    expect(rows).toEqual(before);
  }

  it('creates active taxes and charges that are ready for the calculation (CA-047)', async () => {
    await expect(service.create(tax)).resolves.toEqual({
      ...tax,
      id: '1',
      value: '12.5',
      appliesToCharges: false,
      active: true,
    });
    await expect(service.create(charge)).resolves.toMatchObject({ value: '5.00', active: true });
    await expect(service.listActive()).resolves.toHaveLength(2);
  });

  it('modifies or deactivates a rule', async () => {
    await service.create(tax);
    await expect(service.update('1', { value: '15', appliesToCharges: true })).resolves.toMatchObject({
      name: 'Impuesto',
      value: '15',
      appliesToCharges: true,
    });
    await service.update('1', { active: false });
    await expect(service.listActive()).resolves.toEqual([]);
  });

  it('rejects invalid values and a tax base that makes no sense', async () => {
    await expectRejection(service.create({ ...tax, value: '0' }), 422);
    await expectRejection(service.create({ ...tax, value: '100.1' }), 422);
    await expectRejection(service.create({ ...charge, value: '5.001' }), 422);
    await expectRejection(service.create({ ...charge, appliesToCharges: true }), 422);
    await expectRejection(service.create({ ...tax, mode: 'fijo_por_noche', appliesToCharges: true }), 422);
    await expectRejection(service.get('9'), 404);
    await expectRejection(service.update('9', { active: false }), 404);
  });

  it('does not reinterpret a value when the mode changes', async () => {
    await service.create(charge);
    await expectRejection(service.update('1', { mode: 'porcentaje' }), 422);
    await expect(service.update('1', { mode: 'porcentaje', value: '8' })).resolves.toMatchObject({ value: '8' });
  });
});
