import { ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import type { ServerResponse } from 'node:http';
import type { Repository } from 'typeorm';
import type { StaffRole } from '../../domain/stay-state-machine';
import { isResourceId } from '../../interfaces/http/id.dto';
import { StaffUser } from '../persistence/typeorm/entities/staff-user.entity';
import { PUBLIC_ROUTE, ROUTE_ROLES } from './auth.decorators';
import type { StaffRequest } from './auth.decorators';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectRepository(StaffUser) private readonly staffUsers: Repository<StaffUser>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, [context.getHandler(), context.getClass()]))
      return true;

    const request = context.switchToHttp().getRequest<StaffRequest>();
    const authorization = request.headers.authorization;
    const match = typeof authorization === 'string' ? /^Bearer ([^\s]+)$/i.exec(authorization) : null;
    if (!match) return this.reject(context);

    let claims: Record<string, unknown>;
    try {
      claims = await this.jwt.verifyAsync<Record<string, unknown>>(match[1], { algorithms: ['HS256'] });
    } catch (error: unknown) {
      if (error instanceof Error && ['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
        return this.reject(context);
      }
      throw error;
    }

    if (
      !claims ||
      !isResourceId(claims.sub) ||
      (claims.role !== 'administrador' && claims.role !== 'recepcionista') ||
      typeof claims.exp !== 'number' ||
      !Number.isSafeInteger(claims.exp)
    ) {
      return this.reject(context);
    }

    const staff = await this.staffUsers.findOne({
      where: { id: claims.sub },
      select: { id: true, role: true, active: true, sessionVersion: true },
    });
    if (!staff?.active || staff.role !== claims.role || staff.sessionVersion !== claims.ver)
      return this.reject(context);

    request.staff = { id: staff.id, role: staff.role };
    return true;
  }

  private reject(context: ExecutionContext): never {
    context.switchToHttp().getResponse<ServerResponse>().setHeader('WWW-Authenticate', 'Bearer');
    throw new UnauthorizedException();
  }
}

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_ROUTE, targets)) return true;
    const roles = this.reflector.getAllAndOverride<StaffRole[]>(ROUTE_ROLES, targets);
    const staff = context.switchToHttp().getRequest<StaffRequest>().staff;
    if (!staff || !roles?.includes(staff.role)) throw new ForbiddenException();
    return true;
  }
}
