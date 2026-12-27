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

import type { AlertGroup } from './alert-model';

type Labels = Record<string, string> | null;
const serviceLabels = {
  serviceName: {
    keys: ['service.name', 'service_name'],
    maximum: 256,
    aliases: ['service', 'serviceName', 'job', 'instance']
  },
  serviceNamespace: { keys: ['service.namespace', 'service_namespace'], maximum: 256, aliases: ['serviceNamespace'] },
  environment: {
    keys: ['deployment.environment.name', 'deployment_environment_name'],
    maximum: 128,
    aliases: ['environment', 'deployment.environment']
  }
} as const;

type Dimension = keyof typeof serviceLabels;

// Undefined is absent. Null is present but cannot identify a single value.
export function exactAlertServiceLabel(field: Dimension, ...sources: Labels[]): string | null | undefined {
  const { keys, maximum } = serviceLabels[field];
  let resolved: string | undefined;
  for (const labels of sources) {
    for (const key of keys) {
      const raw = labels?.[key];
      if (raw === undefined) continue;
      const value = raw.trim();
      if (
        !value ||
        value.length > maximum ||
        hasControlCharacter(raw) ||
        (resolved !== undefined && resolved !== value)
      ) {
        return null;
      }
      resolved = value;
    }
  }
  return resolved;
}

export function matchesAlertServiceLabel(field: Dimension, requested: string, ...sources: Labels[]) {
  const expected = requested.trim();
  if (!expected) return true;
  const exact = exactAlertServiceLabel(field, ...sources);
  if (exact !== undefined) return exact === expected;
  return sources.some(labels => serviceLabels[field].aliases.some(key => labels?.[key]?.trim() === expected));
}

export function alertScopeValues({ commonLabels, groupLabels }: Pick<AlertGroup, 'groupLabels' | 'commonLabels'>) {
  const firstValue = (field: Dimension, ...aliases: string[]) => {
    const exact = exactAlertServiceLabel(field, commonLabels, groupLabels);
    return exact === undefined ? aliases.map(key => commonLabels?.[key]).find(Boolean) : exact;
  };
  return [
    firstValue('serviceName', 'serviceName', 'service'),
    firstValue('serviceNamespace', 'serviceNamespace', 'namespace'),
    firstValue('environment', 'environment', 'env'),
    commonLabels?.instance
  ]
    .filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
    .slice(0, 3);
}

function hasControlCharacter(value: string) {
  return [...value].some(character => {
    const code = character.charCodeAt(0);
    return code < 32 || (code >= 127 && code <= 159);
  });
}
