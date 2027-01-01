import { describe, expect, it, jest } from '@jest/globals';
import { ForbiddenException, Logger } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuditPort } from '../../application/ports/out/audit.port';
import type { StaffRole } from '../../domain/stay-state-machine';
import { Roles } from '../auth/auth.decorators';
import { AuditedRolesGuard } from './audited-roles.guard';
import { Audited } from './audited.decorator';

@Roles('administrador')
class RoomsController {
  @Audited({ action: 'modificar_habitacion', resource: 'habitacion', fields: true })
  update(): void {}

  list(): void {}
}

function contextFor(handler: unknown, role: StaffRole, id: unknown): ExecutionContext {
  const headers = new Map<string, string>();
  const request = { staff: { id: '7', role }, params: { id }, body: { typed: 'value' } };
  const response = {
    getHeader: (name: string) => headers.get(name),
    setHeader: (name: string, value: string) => headers.set(name, value),
  };
  return {
    getHandler: () => handler,
    getClass: () => RoomsController,
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ExecutionContext;
}

describe('AuditedRolesGuard', () => {
  const createGuard = () => {
    const record = jest.fn<AuditPort['record']>().mockResolvedValue(undefined);
    return { guard: new AuditedRolesGuard(new Reflector(), { record, list: jest.fn<AuditPort['list']>() }), record };
  };
  const { update, list } = RoomsController.prototype;

  it.each([
    ['3', '3'],
    ['not-an-id', null],
    [undefined, null],
  ])('records a denied action on %s without what was sent', async (id, resourceId) => {
    const { guard, record } = createGuard();
    await expect(guard.canActivate(contextFor(update, 'recepcionista', id))).rejects.toThrow(ForbiddenException);
    expect(record.mock.calls).toEqual([
      [
        [
          {
            action: 'modificar_habitacion',
            outcome: 'rechazado',
            accountId: '7',
            resourceType: 'habitacion',
            resourceId,
            recordCount: null,
            fields: [],
          },
        ],
      ],
    ]);
  });

  it('records nothing when it allows the action or the action is not auditable', async () => {
    const { guard, record } = createGuard();
    await expect(guard.canActivate(contextFor(update, 'administrador', '3'))).resolves.toBe(true);
    await expect(guard.canActivate(contextFor(list, 'recepcionista', '3'))).rejects.toThrow(ForbiddenException);
    expect(record).not.toHaveBeenCalled();
  });

  it('still denies the action when it cannot be recorded', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { guard, record } = createGuard();
    record.mockRejectedValue(new Error('no database'));
    await expect(guard.canActivate(contextFor(update, 'recepcionista', '3'))).rejects.toThrow(ForbiddenException);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
