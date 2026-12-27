/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { Request } from '@playwright/test';
import type { DetectionRequest } from '../../../src/features/instrumentation/model/instrumentation-v2-contract';
import { button, capture, evidence, exchange, expect, input, responseData, test } from './browser';
import { troubleshoot } from './guide-steps';
import { observe, startCheck, withGuide, type DetectionResponse, type Session } from './wizard';

const detectPath = '/api/instrumentation/detect';
const isDetection = (request: Request) => request.method() === 'POST' && new URL(request.url()).pathname === detectPath;

async function retryOffline(s: Session, phase: 'start' | 'poll') {
  const { page, tag } = s;
  const rail = page.locator('aside[tabindex="-1"]');
  const failed = page.waitForEvent('requestfailed', isDetection);
  let request: unknown;
  let links: number;
  try {
    await page.context().setOffline(true);
    if (phase === 'start') await button(page, 'Start signal check').click();
    request = (await failed).postDataJSON();
    expect(request).toMatchObject({ service: s.service });
    if (phase === 'start') expect(request).not.toHaveProperty('startedAt');
    await expect(rail.getByRole('alert')).toContainText('Signal detection is unavailable.');
    await expect(page.locator('[data-guide-traffic]')).toHaveAttribute('data-guide-traffic', 'failed');
    await expect(rail.locator('[data-received]')).toHaveCount(0);
    links = await rail.getByRole('link', { name: 'Open in Explore' }).count();
    expect(links).toBe(0);
    await button(page, 'Troubleshoot missing data').click();
    await expect(rail.locator('[data-help-topic]')).toHaveAttribute('data-help-topic', 'storage');
    await expect(rail.locator('[data-remedy="storage"] li')).toHaveCount(2);
    if (phase === 'start') await capture(page, tag + '-offline-help');
    await button(page, 'Troubleshoot missing data').click();
  } finally {
    await page.context().setOffline(false);
  }
  const retry = await exchange(page, 'POST', detectPath, () => button(page, 'Retry detection').click());
  const retried = retry.request().postDataJSON() as DetectionRequest;
  expect(retried).toEqual(request);
  const receipt = await responseData<DetectionResponse>(retry);
  await observe(s, [], receipt.detectedAt);
  return { request: retried, receipt, links };
}

async function checkInterruptedWindow(s: Session) {
  const opening = await retryOffline(s, 'start');
  const poll = await retryOffline(s, 'poll');
  evidence(s.tag + '-offline', {
    startedAt: opening.receipt.context.startedAt,
    retriedAt: poll.receipt.context.startedAt,
    links: poll.links,
    service: poll.receipt.context.service
  });
  return { opening, poll };
}

async function checkRestartedWindow(s: Session) {
  const [request, opened] = await Promise.all([s.page.waitForRequest(isDetection), startCheck(s)]);
  await observe(s, [], opened.detectedAt);
  const response = await s.page.waitForResponse(r => isDetection(r.request()));
  const receipt = await responseData<DetectionResponse>(response);
  await observe(s, [], receipt.detectedAt);
  return {
    opening: { request: request.postDataJSON() as DetectionRequest, receipt: opened },
    poll: { request: response.request().postDataJSON() as DetectionRequest, receipt }
  };
}

async function checkSkewedWindow(s: Session, direction: 'fast' | 'slow') {
  const offset = direction === 'fast' ? 300_000 : -300_000;
  const measureSkew = async () => {
    const skew = (await s.page.evaluate(() => Date.now())) - Date.now();
    expect(Math.abs(skew - offset)).toBeLessThan(1000);
    return skew;
  };
  const browserAt = Date.now() + offset;
  await s.page.clock.setSystemTime(browserAt);
  const skewMs = await measureSkew();
  const { opening, poll } = direction === 'fast' ? await checkInterruptedWindow(s) : await checkRestartedWindow(s);
  const pollSkewMs = await measureSkew();
  const { context, detectedAt, polling } = opening.receipt;
  expect(opening.request).not.toHaveProperty('startedAt');
  expect(opening.request).not.toHaveProperty('setup');
  expect(context.startedAt).toBe(detectedAt);
  if (direction === 'fast') expect(detectedAt).toBeLessThan(browserAt);
  else expect(detectedAt).toBeGreaterThan(browserAt);
  expect(context.windowEndAt).toBe(detectedAt + 120_000);
  expect(polling.deadlineAt).toBe(context.windowEndAt);
  expect(poll.request.startedAt).toBe(context.startedAt);
  expect(poll.receipt.context).toEqual(context);
  expect(poll.receipt.detectedAt).toBeGreaterThan(detectedAt);
  expect(poll.receipt.detectedAt).toBeLessThan(polling.deadlineAt);
  expect(poll.receipt.polling.decision).toBe('continue_polling');
  expect(poll.receipt.polling.deadlineAt).toBe(polling.deadlineAt);
  const clock = {
    skewMs,
    pollSkewMs,
    sentStartedAt: Object.hasOwn(opening.request, 'startedAt'),
    detectedAt,
    deadlineAt: polling.deadlineAt,
    pollRequestStartedAt: poll.request.startedAt,
    pollStartedAt: poll.receipt.context.startedAt,
    pollDetectedAt: poll.receipt.detectedAt,
    pollDeadlineAt: poll.receipt.polling.deadlineAt
  };
  return { opened: opening.receipt, polled: poll.receipt, clock };
}

test(
  'receipt • no traffic stays pending and a new check cannot inherit old evidence',
  { tag: '@idle' },
  async ({ page, tag }) => {
    test.setTimeout(245_000);
    await withGuide(page, tag, { id: 'hertzbeat_file_logs', supported: ['logs'] }, async s => {
      await test.step('Wait across two detector polls and verify no Explore link appears', async () => {
        const { polled: first, clock: fast } =
          await test.step('Start five minutes fast, interrupt a poll and retry the same window', () =>
            checkSkewedWindow(s, 'fast'));
        const waiting = await observe(s, [], first.detectedAt + 1);
        expect(waiting.context.startedAt).toBe(first.context.startedAt);
        await expect(button(page, 'New signal check')).toBeDisabled();
        const retry = button(page, 'Retry detection');
        await expect(retry).toBeVisible({ timeout: 137_000 });
        const expired = await observe(s, [], first.polling.deadlineAt);
        expect(expired.polling.decision).toBe('manual_retry');
        expect(expired.context.startedAt).toBe(first.context.startedAt);
        await expect(page.locator('[data-check-result="logs"]')).toContainText('Not observed in window');
        await troubleshoot(page, ['logs'], tag + '-expired-help');
        const polls = s.reports.length;
        const retried = await exchange(page, 'POST', detectPath, () => retry.click());
        expect(retried.request().postDataJSON() as unknown).toMatchObject({ startedAt: first.context.startedAt });
        const rechecked = await responseData<DetectionResponse>(retried);
        expect(rechecked.context).toEqual(expired.context);
        expect(rechecked.polling).toEqual(expired.polling);
        await expect.poll(() => s.reports.length).toBeGreaterThan(polls);
        expect(s.reports.every(report => report.context.startedAt === first.context.startedAt)).toBe(true);
        expect(s.reports.every(report => report.signals.logs.status === 'waiting')).toBe(true);
        await expect(button(page, 'New signal check')).toBeEnabled();
        const { opened: next, clock: slow } =
          await test.step('Restart five minutes slow and poll the new server window', () =>
            checkSkewedWindow(s, 'slow'));
        expect(next.context.startedAt).toBeGreaterThan(expired.detectedAt);
        evidence(tag + '-waiting', {
          fast,
          slow,
          before: waiting.signals,
          after: next.signals,
          polls,
          deadline: expired.polling.deadlineAt,
          decision: expired.polling.decision,
          expiredAt: expired.detectedAt,
          startedAt: first.context.startedAt,
          restartedAt: next.context.startedAt
        });
      });
      await test.step('Edit and rebuild without carrying a previous receipt into the next session', async () => {
        const previous = s.reports.at(-1)!.context.startedAt;
        await button(page, 'Edit').click();
        await expect(input(page, 'Service name')).toHaveValue(tag);
        await expect(input(page, 'Log file or pattern')).toHaveValue('/var/log/' + tag + '/*.log');
        await expect(page.locator('[data-received]')).toHaveCount(0);
        await button(page, 'Next').click();
        const request = await exchange(page, 'POST', '/api/instrumentation/render', () =>
          button(page, 'Generate guide').click()
        );
        expect(request.request().postData()?.includes(s.token)).toBe(false);
        await expect(page.locator('[data-guide-traffic]')).toHaveAttribute('data-guide-traffic', 'start');
        await expect(page.locator('[data-received]')).toHaveCount(0);
        await expect(button(page, 'Start signal check')).toBeEnabled();
        s.reports.length = 0;
        const current = await startCheck(s);
        expect(current.context.startedAt).toBeGreaterThan(previous);
        await observe(s, []);
        await capture(page, tag + '-edit');
        evidence(tag + '-edit', { previous, current: current.context.startedAt, service: current.context.service });
      });
    });
  }
);
