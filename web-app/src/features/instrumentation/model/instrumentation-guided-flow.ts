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

import type { Recipe, Selection, ServiceIdentity } from './instrumentation-v2-contract';

export const INSTRUMENTATION_CONFIGURE_PHASES = ['service', 'destination', 'guide'] as const;
export type InstrumentationConfigurePhase = (typeof INSTRUMENTATION_CONFIGURE_PHASES)[number];

export function serviceConfigurationReady(
  service: ServiceIdentity,
  platform: string | undefined,
  platformOptions: string[],
  application = false,
  recipeId?: string
) {
  return (
    serviceIdentityReady(service, application, recipeId) &&
    (platformOptions.length <= 1 || Boolean(platform && platformOptions.includes(platform)))
  );
}

export function serviceIdentityReady(service: ServiceIdentity, application: boolean, recipeId?: string) {
  return (
    Boolean(service.name.trim()) && !Object.values(serviceIdentityErrors(service, application, recipeId)).some(Boolean)
  );
}

export function serviceIdentityErrors(service: ServiceIdentity, application: boolean, recipeId?: string) {
  const instance = service.serviceInstanceId?.trim() ?? '';
  const endpoint = service.endpoint?.trim() ?? '';
  return {
    name: resourceError(service.name, recipeId),
    namespace: resourceError(service.namespace),
    environment: resourceError(service.environment),
    serviceInstanceId:
      unsafeDimension(instance, 256) || (application && /[^A-Za-z0-9._:/@-]/.test(instance)) ? 'instance' : undefined,
    endpoint: unsafeDimension(endpoint, 512) || !validRoute(endpoint) ? 'endpoint' : undefined
  } as const;
}

function resourceError(input: string, recipeId?: string) {
  const value = input.trim();
  if (!value) return undefined;
  if (recipeId === 'hertzbeat_prometheus' || recipeId === 'hertzbeat_file_logs' || recipeId === 'nginx') {
    return /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) ? undefined : ('managedSource' as const);
  }
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/.test(value) ? undefined : ('resource' as const);
}

function unsafeDimension(input: string, max: number) {
  return input.length > max || /["\\\p{Cc}]/u.test(input);
}

function validRoute(value: string) {
  if (value.startsWith('//') || value.includes('://') || /[#\s]/u.test(value)) return false;
  // The server accepts optional route parameters such as {id?} and :id?, never query strings.
  return value.split('/').every(
    segment =>
      !segment
        .replace(/\?(?=})/g, '')
        .replace(/^(:[^?]*)\?$/, '$1')
        .includes('?')
  );
}

// Match RecipeOption.signalsFor until the generated guide supplies the exact capabilities.
export function senderSignals(
  signals: Recipe['signals'],
  language?: string,
  environment?: string,
  platform?: string,
  previewPlatforms?: string[]
): Recipe['signals'] {
  if (previewPlatforms?.length && (!platform || previewPlatforms.includes(platform))) {
    const preview = (status: Recipe['signals']['logs']) => (status === 'supported' ? 'preview' : status);
    return { metrics: preview(signals.metrics), logs: preview(signals.logs), traces: preview(signals.traces) };
  }
  const limited = language === 'dotnet' || language === 'go';
  if (limited && signals.logs === 'supported' && (environment !== 'vm' || platform !== 'linux_arm64')) {
    return { ...signals, logs: 'preview' };
  }
  return signals;
}

export function selectionFromRecipe(recipe?: Recipe): Partial<Selection> {
  if (!recipe) return {};
  return {
    recipeId: recipe.id,
    ...(recipe.language ? { language: recipe.language } : {}),
    ...(recipe.framework ? { framework: recipe.framework } : {}),
    ...(recipe.method ? { method: recipe.method } : {}),
    ...(recipe.environments[0] ? { environment: recipe.environments[0] } : {}),
    ...(recipe.platforms.length === 1 ? { platform: recipe.platforms[0] } : {})
  };
}

export function copySelection(value: Selection): Selection {
  return {
    sourceKind: value.sourceKind,
    recipeId: value.recipeId,
    ...(value.language ? { language: value.language } : {}),
    ...(value.framework ? { framework: value.framework } : {}),
    ...(value.method ? { method: value.method } : {}),
    ...(value.environment ? { environment: value.environment } : {}),
    ...(value.platform ? { platform: value.platform } : {})
  };
}
