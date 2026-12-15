import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLE_RANK, type MemberRole } from '@wa/shared';
import type { Request } from 'express';
import { MIN_ROLE_KEY } from '../decorators/roles.decorator';
import type { AuthUser } from '../types';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const minRole = this.reflector.getAllAndOverride<MemberRole | undefined>(MIN_ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!minRole) return true;

    const user = context.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (!user || ROLE_RANK[user.role] < ROLE_RANK[minRole]) {
      throw new ForbiddenException('You do not have permission to perform this action');
    }
    return true;
  }
}
