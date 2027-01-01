import { describe, expect, it } from '@jest/globals';
import { ForbiddenException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { StaffRole } from '../../domain/stay-state-machine';
import { Public, Roles } from './auth.decorators';
import { RolesGuard } from './auth.guards';

@Roles('administrador')
class ProtectedController {
  inherited(): void {}

  @Roles('administrador', 'recepcionista')
  shared(): void {}

  @Public()
  open(): void {}
}

class UndeclaredController {
  handler(): void {}
}

function contextFor(controller: object, handler: unknown, role?: StaffRole): ExecutionContext {
  const request = role ? { staff: { id: '1', role } } : {};
  return {
    getHandler: () => handler,
    getClass: () => controller,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard (RF-003)', () => {
  const guard = new RolesGuard(new Reflector());
  const { inherited, shared, open } = ProtectedController.prototype;

  it('applies the role declared on the controller', () => {
    expect(guard.canActivate(contextFor(ProtectedController, inherited, 'administrador'))).toBe(true);
    expect(() => guard.canActivate(contextFor(ProtectedController, inherited, 'recepcionista'))).toThrow(
      ForbiddenException,
    );
  });

  it('lets a handler open an operation to both roles', () => {
    for (const role of ['administrador', 'recepcionista'] as const) {
      expect(guard.canActivate(contextFor(ProtectedController, shared, role))).toBe(true);
    }
  });

  it('denies by default: a route without declared roles is closed even to an administrator', () => {
    const context = contextFor(UndeclaredController, UndeclaredController.prototype.handler, 'administrador');
    expect(() => guard.canActivate(context)).toThrow(ForbiddenException);
  });

  it('needs an authenticated account except on public routes', () => {
    expect(() => guard.canActivate(contextFor(ProtectedController, shared))).toThrow(ForbiddenException);
    expect(guard.canActivate(contextFor(ProtectedController, open))).toBe(true);
  });
});
