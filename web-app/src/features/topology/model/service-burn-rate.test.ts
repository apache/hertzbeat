/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, expect, it } from 'vitest';
import { burnRateSettings, eligibleBurnTargets } from './service-burn-rate';
import { objectiveDraft } from './service-objective-draft';

describe('service burn rate settings', () => {
  const settings = objectiveDraft({
    revision: 1,
    targetBasisPoints: 9900,
    windowDays: 30,
    componentId: null,
    additionalTargets: [{ windowDays: 90, targetBasisPoints: 10000 }]
  });
  const rule = { enabled: true, targetDays: 30, longMinutes: 60, shortMinutes: 5, threshold: 6 };

  it('only offers targets with an error budget and rejects an impossible threshold', () => {
    const targets = eligibleBurnTargets(settings);
    expect(targets).toEqual([{ windowDays: 30, maxMultiplier: 100 }]);
    expect(burnRateSettings(rule, targets)).toEqual(rule);
    expect(burnRateSettings({ ...rule, threshold: 101 }, targets)).toBeNull();
    expect(burnRateSettings({ ...rule, targetDays: 90 }, targets)).toBeNull();
  });

  it('rejects missing inputs and keeps a disabled configuration after the target is removed', () => {
    const targets = eligibleBurnTargets(settings);
    expect(burnRateSettings({ ...rule, shortMinutes: null }, targets)).toBeNull();
    expect(burnRateSettings({ ...rule, shortMinutes: 60 }, targets)).toBeNull();
    const disabled = { ...rule, enabled: false };
    expect(burnRateSettings(disabled, [])).toEqual(disabled);
    expect(burnRateSettings(undefined, targets)).toBeUndefined();
  });
});
