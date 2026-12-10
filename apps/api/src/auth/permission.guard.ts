import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { evaluateAuthorization, type Capability } from '@attendpro/domain';
import type { Request } from 'express';
import { REQUIRED_CAPABILITY_KEY } from './decorators.js';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredCapability = this.reflector.getAllAndOverride<Capability | undefined>(
      REQUIRED_CAPABILITY_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!requiredCapability) {
      return true;
    }

    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.auth;
    if (!auth) {
      throw new ForbiddenException({
        code: 'UNAUTHENTICATED',
        message: 'Authentication required.',
      });
    }

    const decision = evaluateAuthorization({
      authenticated: true,
      accountActive: true,
      mfaSatisfied: auth.mfaSatisfied,
      activeRole: auth.activeRole,
      capability: requiredCapability,
      assignments: auth.assignments,
    });

    if (!decision.allowed) {
      throw new ForbiddenException({
        code: decision.reason,
        message: 'You do not have permission to perform this action.',
      });
    }

    return true;
  }
}
