import { describe, expect, it, vi } from 'vitest';

const deliverWebhook = vi.fn();
const proxyActivities = vi.fn(() => ({ deliverWebhook }));
vi.mock('@temporalio/workflow', () => ({ proxyActivities }));

describe('sendWebhookWorkflow', () => {
  it('delivers through an activity that Temporal retries with backoff', async () => {
    const { sendWebhookWorkflow } = await import('./send.webhook.workflow');

    expect(proxyActivities).toHaveBeenCalledWith(
      expect.objectContaining({
        taskQueue: 'main',
        retry: {
          maximumAttempts: 6,
          backoffCoefficient: 2,
          initialInterval: '30 seconds',
        },
      })
    );

    deliverWebhook.mockResolvedValueOnce(true);
    await expect(
      sendWebhookWorkflow({ organizationId: 'org', webhookId: 'w1', body: '{}' })
    ).resolves.toBe(true);
    expect(deliverWebhook).toHaveBeenCalledWith('org', 'w1', '{}');
  });

  it('does not swallow a failed delivery, so the retries apply', async () => {
    const { sendWebhookWorkflow } = await import('./send.webhook.workflow');
    deliverWebhook.mockRejectedValueOnce(new Error('Webhook w1 answered 503'));

    await expect(
      sendWebhookWorkflow({ organizationId: 'org', webhookId: 'w1', body: '{}' })
    ).rejects.toThrow('503');
  });
});
