import { describe, expect, it } from 'vitest';
import { Reflector } from '@nestjs/core';
import { ThrottlerException, ThrottlerStorageService } from '@nestjs/throttler';
import { ThrottlerBehindProxyGuard } from '@gitroom/nestjs-libraries/throttler/throttler.provider';

const DEFAULT_LIMIT = 3;

const makeGuard = async () => {
  const guard = new ThrottlerBehindProxyGuard(
    { throttlers: [{ name: 'default', ttl: 3600000, limit: DEFAULT_LIMIT }] },
    new ThrottlerStorageService(),
    new Reflector()
  );
  await guard.onModuleInit();
  return guard;
};

class Handler {}
const handler = () => undefined;

const context = (org?: Record<string, unknown>) => {
  const req = {
    url: '/public/v1/posts',
    method: 'POST',
    headers: {},
    ip: '1.2.3.4',
    org,
  };
  const res = { header: () => undefined };
  return {
    getClass: () => Handler,
    getHandler: () => handler,
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as any;
};

// Counts how many POST /public/v1/posts calls pass before the guard refuses
const allowedCalls = async (org: Record<string, unknown>, tries = 10) => {
  const guard = await makeGuard();
  for (let i = 0; i < tries; i++) {
    try {
      await guard.canActivate(context(org));
    } catch (err) {
      expect(err).toBeInstanceOf(ThrottlerException);
      return i;
    }
  }
  return tries;
};

describe('ThrottlerBehindProxyGuard posting limit', () => {
  it('uses the global limit when the organisation has none', async () => {
    expect(await allowedCalls({ id: 'org-a', postingLimit: null })).toBe(DEFAULT_LIMIT);
  });

  it("uses the organisation's own limit when it is set", async () => {
    expect(await allowedCalls({ id: 'org-b', postingLimit: 5 })).toBe(5);
    expect(await allowedCalls({ id: 'org-c', postingLimit: 1 })).toBe(1);
  });

  it('ignores a limit of 0', async () => {
    expect(await allowedCalls({ id: 'org-d', postingLimit: 0 })).toBe(DEFAULT_LIMIT);
  });

  it('does not count other routes', async () => {
    const guard = await makeGuard();
    const ctx = context({ id: 'org-e', postingLimit: 1 });
    ctx.switchToHttp().getRequest().method = 'GET';
    for (let i = 0; i < 5; i++) {
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
    }
  });
});
