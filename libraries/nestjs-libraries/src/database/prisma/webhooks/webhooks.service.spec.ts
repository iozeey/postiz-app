import { describe, expect, it, vi } from 'vitest';
import { createHmac, timingSafeEqual } from 'crypto';
import {
  WEBHOOK_SIGNATURE_HEADER,
  WebhooksService,
} from '@gitroom/nestjs-libraries/database/prisma/webhooks/webhooks.service';

const SECRET = 'a'.repeat(64);

// The receiver-side check from alprints-studio/docs/jobs-api.md
const fromAlprints = (rawBody: string, header: string, secret: string) => {
  const [, t, v1] = /t=(\d+),v1=([a-f0-9]+)/.exec(header ?? '') ?? [];
  if (!t || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false;
  const want = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest();
  const got = Buffer.from(v1, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
};

const makeService = (rows: Array<{ id: string; url: string; secret: string | null } | null>) => {
  const repository = {
    getWebhookById: vi.fn(),
    fillMissingSecrets: vi.fn().mockResolvedValue([]),
    getWebhooks: vi.fn(),
  };
  rows.forEach((row) => repository.getWebhookById.mockResolvedValueOnce(row));
  return { repository, service: new WebhooksService(repository as any) };
};

const stubFetch = (status: number) => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: status < 300, status });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('WebhooksService.signature', () => {
  it('uses the t=<unix>,v1=<hex> format Studio receivers verify', () => {
    const { service } = makeService([]);
    const body = JSON.stringify({ id: 'post-1', content: 'héllo' });
    const header = service.signature(SECRET, body, Math.floor(Date.now() / 1000));

    expect(header).toMatch(/^t=\d+,v1=[a-f0-9]{64}$/);
    expect(fromAlprints(body, header, SECRET)).toBe(true);
  });

  it('fails the check for a changed body, another secret or a stale time', () => {
    const { service } = makeService([]);
    const now = Math.floor(Date.now() / 1000);
    const header = service.signature(SECRET, '{"a":1}', now);

    expect(fromAlprints('{"a":2}', header, SECRET)).toBe(false);
    expect(fromAlprints('{"a":1}', header, 'b'.repeat(64))).toBe(false);
    expect(
      fromAlprints('{"a":1}', service.signature(SECRET, '{"a":1}', now - 301), SECRET)
    ).toBe(false);
  });
});

describe('WebhooksService.sendWebhook', () => {
  it('posts the exact body with a valid signature header', async () => {
    const { service } = makeService([
      { id: 'w1', url: 'https://example.com/hook', secret: SECRET },
    ]);
    const fetchMock = stubFetch(200);
    const body = '{"id":"post-1"}';

    await expect(service.sendWebhook('org', 'w1', body)).resolves.toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://example.com/hook');
    expect(init.body).toBe(body);
    expect(init.dispatcher).toBeDefined();
    expect(
      fromAlprints(body, init.headers[WEBHOOK_SIGNATURE_HEADER], SECRET)
    ).toBe(true);
  });

  it('throws when the receiver does not answer 2xx, so Temporal retries it', async () => {
    const { service } = makeService([
      { id: 'w1', url: 'https://example.com/hook', secret: SECRET },
    ]);
    stubFetch(503);

    await expect(service.sendWebhook('org', 'w1', '{}')).rejects.toThrow('503');
  });

  it('lets a network error through for the same reason', async () => {
    const { service } = makeService([
      { id: 'w1', url: 'https://example.com/hook', secret: SECRET },
    ]);
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('ECONNREFUSED')));

    await expect(service.sendWebhook('org', 'w1', '{}')).rejects.toThrow('ECONNREFUSED');
  });

  it('sends nothing when the webhook was deleted', async () => {
    const { service } = makeService([null]);
    const fetchMock = stubFetch(200);

    await expect(service.sendWebhook('org', 'w1', '{}')).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives an older webhook a secret before signing', async () => {
    const { service, repository } = makeService([
      { id: 'w1', url: 'https://example.com/hook', secret: null },
      { id: 'w1', url: 'https://example.com/hook', secret: SECRET },
    ]);
    const fetchMock = stubFetch(200);

    await service.sendWebhook('org', 'w1', '{}');

    expect(repository.fillMissingSecrets).toHaveBeenCalledWith('org', ['w1']);
    expect(
      fromAlprints('{}', fetchMock.mock.calls[0][1].headers[WEBHOOK_SIGNATURE_HEADER], SECRET)
    ).toBe(true);
  });
});

describe('WebhooksService.getWebhooks', () => {
  it('fills missing secrets and returns the re-read list', async () => {
    const { service, repository } = makeService([]);
    const after = [{ id: 'w1', secret: SECRET }, { id: 'w2', secret: SECRET }];
    repository.getWebhooks
      .mockResolvedValueOnce([{ id: 'w1', secret: SECRET }, { id: 'w2', secret: null }])
      .mockResolvedValueOnce(after);

    await expect(service.getWebhooks('org')).resolves.toBe(after);
    expect(repository.fillMissingSecrets).toHaveBeenCalledWith('org', ['w2']);
  });

  it('does not write when every webhook has a secret', async () => {
    const { service, repository } = makeService([]);
    repository.getWebhooks.mockResolvedValueOnce([{ id: 'w1', secret: SECRET }]);

    await service.getWebhooks('org');
    expect(repository.fillMissingSecrets).not.toHaveBeenCalled();
  });
});
