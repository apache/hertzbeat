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

import { burnRateConfiguration, type BurnRateConfiguration } from './service-context';
import type { ObjectiveDraft } from './service-objective-draft';

export type BurnRateTarget = { windowDays: number; maxMultiplier: number };
export type BurnRateDraft = Omit<BurnRateConfiguration, 'longMinutes' | 'shortMinutes' | 'threshold'> & {
  longMinutes: number | null;
  shortMinutes: number | null;
  threshold: number | null;
};

export function eligibleBurnTargets({ days, target, additional }: ObjectiveDraft): BurnRateTarget[] {
  return [{ windowDays: days, target }, ...additional].flatMap(window => {
    if (window.target === null) return [];
    const budget = 10_000 - Math.round(window.target * 100);
    return budget > 0 && budget < 10_000 ? [{ windowDays: window.windowDays, maxMultiplier: 10_000 / budget }] : [];
  });
}

export function burnRateSettings(draft: BurnRateDraft | undefined, targets: BurnRateTarget[]) {
  if (!draft) return undefined;
  const parsed = burnRateConfiguration.safeParse(draft);
  if (!parsed.success) return null;
  const selected = targets.find(target => target.windowDays === draft.targetDays);
  return !parsed.data.enabled || (selected && parsed.data.threshold <= selected.maxMultiplier) ? parsed.data : null;
}
