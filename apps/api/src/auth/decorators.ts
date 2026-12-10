import { SetMetadata } from '@nestjs/common';
import type { Capability, DelegateCapability } from '@attendpro/domain';

export const IS_PUBLIC_KEY = 'attendpro:isPublic';
export const ALLOW_PENDING_MFA_KEY = 'attendpro:allowPendingMfa';
export const REQUIRED_CAPABILITY_KEY = 'attendpro:requiredCapability';
export const ALLOW_DELEGATE_CAPABILITY_KEY = 'attendpro:allowDelegateCapability';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const AllowPendingMfa = () => SetMetadata(ALLOW_PENDING_MFA_KEY, true);
export const RequireCapability = (capability: Capability) =>
  SetMetadata(REQUIRED_CAPABILITY_KEY, capability);
export const AllowDelegateCapability = (capability: DelegateCapability) =>
  SetMetadata(ALLOW_DELEGATE_CAPABILITY_KEY, capability);
