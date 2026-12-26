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

import type { FacetDefinition } from './log-facet-catalog';

type FieldOption = { id: string; label: string; removable?: boolean };
export function logFacetGroups(
  options: { value: string; label: string }[],
  core: FieldOption[],
  added: FieldOption[],
  definitions: FacetDefinition[],
  hidden: readonly string[]
) {
  const favorite = new Map([...core, ...added].map(field => [field.id, field]));
  const declared = new Map(definitions.map(def => [def.field, def]));
  const grouped = new Map<string, FieldOption[]>();
  const primary = [...favorite.values()].filter(field => !hidden.includes(field.id) && !declared.has(field.id));
  const other: FieldOption[] = [];
  for (const option of options) {
    if (hidden.includes(option.value)) continue;
    const field = favorite.get(option.value) ?? { id: option.value, label: option.label };
    const def = declared.get(field.id);
    if (def) {
      const members = grouped.get(def.group) ?? [];
      members.push({ ...field, label: option.label });
      grouped.set(def.group, members);
    } else if (!favorite.has(field.id)) other.push(field);
  }
  return { primary, grouped, other };
}
