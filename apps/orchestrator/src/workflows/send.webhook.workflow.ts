import { proxyActivities } from '@temporalio/workflow';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';

// 6 tries over about 15 minutes: 30s, 1m, 2m, 4m, 8m between them
const { deliverWebhook } = proxyActivities<PostActivity>({
  startToCloseTimeout: '1 minute',
  taskQueue: 'main',
  retry: {
    maximumAttempts: 6,
    backoffCoefficient: 2,
    initialInterval: '30 seconds',
  },
});

// One workflow per webhook delivery, so a failing receiver is retried on its
// own without holding the post workflow or sending the other webhooks again
export async function sendWebhookWorkflow({
  organizationId,
  webhookId,
  body,
}: {
  organizationId: string;
  webhookId: string;
  body: string;
}) {
  return deliverWebhook(organizationId, webhookId, body);
}
