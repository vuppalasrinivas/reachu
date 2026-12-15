import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { MemberRole } from '@wa/shared';
import { RolesGuard } from './roles.guard';

function ctx(role: MemberRole): ExecutionContext {
  return {
    getHandler: () => undefined,
    getClass: () => undefined,
    switchToHttp: () => ({ getRequest: () => ({ user: { role } }) }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  const reflector = new Reflector();
  const guard = new RolesGuard(reflector);

  it('allows routes without a role requirement', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValueOnce(undefined);
    expect(guard.canActivate(ctx('member'))).toBe(true);
  });

  it.each<[MemberRole, boolean]>([
    ['member', false],
    ['admin', true],
    ['owner', true],
  ])('min role admin, user %s → allowed=%s', (role, allowed) => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValueOnce('admin');
    if (allowed) expect(guard.canActivate(ctx(role))).toBe(true);
    else expect(() => guard.canActivate(ctx(role))).toThrow(ForbiddenException);
  });
});
