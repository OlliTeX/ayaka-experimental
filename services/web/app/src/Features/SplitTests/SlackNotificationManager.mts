import logger from '@overleaf/logger'
import Settings from '@overleaf/settings'
import type { IncomingWebhookSendArguments } from '@slack/webhook'
import { IncomingWebhook } from '@slack/webhook'
import moment from 'moment'
import SplitTestUtils from './SplitTestUtils.mts'
import type { SplitTestObject, SplitTestVariant } from './types.d.ts'

async function sendNotification(
  splitTest: SplitTestObject,
  action: string,
  user: { email: string }
) {
  // a version always exists here: sendNotification is only called right
  // after a version was created/updated
  const lastVersion = SplitTestUtils.getHighestVersion(splitTest)!
  const url = lastVersion.analyticsEnabled
    ? Settings.splitTest.notification.splitTestSlackWebhookUrl
    : Settings.splitTest.notification.gradualRolloutSlackWebhookUrl
  if (!url) {
    logger.info('Skipping slack notification as webhook URL is not configured')
    return
  }

  const webhook = new IncomingWebhook(url)

  const defaultRolloutPercent =
    100 -
    lastVersion.variants.reduce(
      (total: number, variant: SplitTestVariant) =>
        total + variant.rolloutPercent,
      0
    )
  const variantsConfig = [
    `- default: ${defaultRolloutPercent}%`,
    ...lastVersion.variants.map(
      (variant: SplitTestVariant) =>
        `- ${variant.name}: ${variant.rolloutPercent}%`
    ),
  ].join('\n')

  const date = splitTest.archived ? splitTest.archivedAt : lastVersion.createdAt
  const comment =
    action !== 'archived' && lastVersion.comment
      ? `with comment: ${lastVersion.comment}`
      : ''

  const payload = {
    name: splitTest.name,
    action,
    phase: lastVersion.phase,
    description: splitTest.description,
    ticketURL: splitTest.ticketUrl,
    variantsConfig,
    active: lastVersion.active.toString(),
    author: user.email,
    date: moment(date).utc().format('Do MMM YYYY, h:mm a') + ' UTC',
    comment,
    versionNumber: `${lastVersion.versionNumber}`,
    url: `${Settings.siteUrl}/admin/split-test/edit/${splitTest.name}`,
  }
  try {
    const { send: sendPayload } = webhook // workaround for the lint_flag_res_send_usage rule false-positive
    await sendPayload.call(
      webhook,
      payload as unknown as IncomingWebhookSendArguments
    )
  } catch (err) {
    logger.error(
      { err },
      'Failed to notify split test notifications Slack webhook'
    )
  }
}

export default {
  sendNotification,
}
