import { createParamDecorator, SetMetadata, UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import type { StaffRole } from '../../domain/stay-state-machine';

export const PUBLIC_ROUTE = Symbol('PUBLIC_ROUTE');
export const ROUTE_ROLES = Symbol('ROUTE_ROLES');
export const Public = () => SetMetadata(PUBLIC_ROUTE, true);
export const Roles = (...roles: StaffRole[]) => SetMetadata(ROUTE_ROLES, roles);

export interface AuthenticatedStaff {
  readonly id: string;
  readonly role: StaffRole;
}

export interface StaffRequest extends IncomingMessage {
  staff?: AuthenticatedStaff;
}

export const CurrentStaff = createParamDecorator((_data: unknown, context: ExecutionContext): AuthenticatedStaff => {
  const staff = context.switchToHttp().getRequest<StaffRequest>().staff;
  if (!staff) throw new UnauthorizedException();
  return staff;
});
