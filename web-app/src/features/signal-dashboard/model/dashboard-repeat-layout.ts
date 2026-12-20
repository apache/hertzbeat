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

import type { DashboardGridItems, HertzBeatDashboardDocument } from '@/platform/perses';
import type { DashboardVariables } from './signal-dashboard-view-query';
import { dashboardVariableScopes } from './dashboard-variable-values';
import { projectDashboardItems } from './signal-dashboard-authoring';

export function dashboardDisplayItems(
  items: DashboardGridItems,
  doc: HertzBeatDashboardDocument,
  variables: DashboardVariables,
  editing: boolean,
  narrow = false
) {
  const rows: {
    key: string;
    id: string;
    x: number;
    y: number;
    w: number;
    h: number;
    variables: DashboardVariables;
    label?: string | undefined;
  }[] = [];
  const projection = projectDashboardItems(items, narrow);
  for (const item of [...projection].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const repeat = editing ? undefined : item.repeatVariable;
    const id = item.content.$ref.slice('#/spec/panels/'.length);
    const scopes = repeat
      ? dashboardVariableScopes(doc, variables, new Set([repeat.value]))
      : [{ values: variables, labels: [] }];
    const count = scopes.length;
    const { vertical, cols } = repeatColumns(item.width, repeat, count, narrow);
    const height = Math.ceil(count / cols);
    const top = rows.reduce(
      (y, row) =>
        row.y + row.h > y && item.x < row.x + row.w && row.x < item.x + item.width && row.y < y + item.height * height
          ? row.y + row.h
          : y,
      item.y
    );
    scopes.forEach((scope, index) => {
      const column = vertical ? Math.floor(index / height) : index % cols;
      const line = vertical ? index % height : Math.floor(index / cols);
      const left = Math.floor((column * item.width) / cols);
      rows.push({
        id,
        key: repeat ? id + ':' + index : id,
        x: item.x + left,
        y: top + line * item.height,
        w: Math.floor(((column + 1) * item.width) / cols) - left,
        h: item.height,
        variables: scope.values,
        label: scope.labels.join(' · ')
      });
    });
  }
  return rows;
}

function repeatColumns(
  width: number,
  repeat: DashboardGridItems[number]['repeatVariable'],
  count: number,
  narrow: boolean
) {
  const vertical = repeat?.alignment === 'vertical';
  const per = Math.max(1, Math.min(count, repeat?.maxPer ?? (vertical ? count : width)));
  const cols = narrow ? 1 : Math.max(1, Math.min(width, vertical ? Math.ceil(count / per) : per));
  return { vertical, cols };
}
