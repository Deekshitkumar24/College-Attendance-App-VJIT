import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { AUTH_POLICY } from '@attendpro/domain';
import { Redis } from 'ioredis';

export interface RateLimitDecision {
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
}

@Injectable()
export class RateLimitService implements OnModuleDestroy {
  private readonly redis: Redis;
  private readonly keyPrefix: string;

  constructor() {
    const redisUrl = process.env.REDIS_URL || 'redis://localhost:6379';
    this.keyPrefix = process.env.RATE_LIMIT_PREFIX || 'attendpro:rl';
    this.redis = new Redis(redisUrl, {
      maxRetriesPerRequest: 2,
      lazyConnect: true,
    });
  }

  private async consume(bucketKey: string, limit: number, windowSeconds: number): Promise<RateLimitDecision> {
    if (process.env.RATE_LIMIT_DISABLED === 'true') {
      return { allowed: true, count: 0, limit, retryAfterSeconds: 0 };
    }

    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }

    const key = `${this.keyPrefix}:${bucketKey}`;
    const count = await this.redis.incr(key);
    if (count === 1) {
      await this.redis.expire(key, windowSeconds);
    }
    const ttl = await this.redis.ttl(key);
    const retryAfterSeconds = ttl > 0 ? ttl : windowSeconds;

    return {
      allowed: count <= limit,
      count,
      limit,
      retryAfterSeconds,
    };
  }

  async checkAccountLimit(action: string, accountKey: string): Promise<RateLimitDecision> {
    const normalized = accountKey.trim().toLowerCase() || 'anonymous';
    const windowSeconds = AUTH_POLICY.LOCKOUT_WINDOW_MINUTES * 60;
    return this.consume(
      `acct:${action}:${normalized}`,
      AUTH_POLICY.PROPOSED_RATE_LIMIT_ACCOUNT_15M,
      windowSeconds,
    );
  }

  async checkIpLimit(action: string, ip: string): Promise<RateLimitDecision> {
    const normalizedIp = ip.trim() || 'unknown';
    const windowSeconds = AUTH_POLICY.LOCKOUT_WINDOW_MINUTES * 60;
    return this.consume(
      `ip:${action}:${normalizedIp}`,
      AUTH_POLICY.PROPOSED_RATE_LIMIT_IP_15M,
      windowSeconds,
    );
  }

  async clearTestBuckets(namespace = this.keyPrefix): Promise<void> {
    if (this.redis.status === 'wait') {
      await this.redis.connect();
    }
    const keys = await this.redis.keys(`${namespace}:*`);
    if (keys.length > 0) {
      await this.redis.del(...keys);
    }
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }
}
