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

import type { HertzBeatDashboardDocument } from '@/platform/perses';
import type { DashboardVariables } from './signal-dashboard-view-query';

export function dashboardVariableScopes(
  doc: HertzBeatDashboardDocument,
  overrides: DashboardVariables,
  names: ReadonlySet<string>
) {
  let scopes: { values: DashboardVariables; labels: string[] }[] = [{ values: { ...overrides }, labels: [] }];
  for (const variable of doc.spec.variables) {
    const name = variable.spec.name;
    if (!names.has(name)) continue;
    const values = selectedValues(variable, overrides[name]);
    if (!values.length || scopes.length * values.length > 100) return [];
    if (variable.kind === 'ListVariable' && values.some(v => !variable.spec.plugin.spec.values.includes(v))) return [];
    scopes = scopes.flatMap(scope =>
      values.map(v => ({
        values: { ...scope.values, [name]: v },
        labels: [...scope.labels, v]
      }))
    );
  }
  return scopes;
}

export function dashboardLinkValues(
  doc: HertzBeatDashboardDocument,
  overrides: DashboardVariables
): DashboardVariables {
  return Object.fromEntries(
    doc.spec.variables.map(variable => {
      const value =
        overrides[variable.spec.name] ??
        (variable.kind === 'ListVariable' ? variable.spec.defaultValue : variable.spec.value);
      return [
        variable.spec.name,
        variable.kind === 'ListVariable' && value === '$__all' ? variable.spec.plugin.spec.values : value
      ];
    })
  );
}

function selectedValues(
  variable: HertzBeatDashboardDocument['spec']['variables'][number],
  override: string | string[] | undefined
) {
  const value = override ?? (variable.kind === 'ListVariable' ? variable.spec.defaultValue : variable.spec.value);
  if (Array.isArray(value)) return variable.kind === 'ListVariable' && variable.spec.allowMultiple ? value : [];
  if (value === '$__all')
    return variable.kind === 'ListVariable' && variable.spec.allowAllValue ? variable.spec.plugin.spec.values : [];
  return [value];
}

export function dashboardListSelection(next: string | string[], previous: string | string[]) {
  if (!Array.isArray(next) || !next.includes('$__all')) return next;
  if (previous === '$__all' && next.length > 1) return next.filter(value => value !== '$__all');
  return '$__all';
}
