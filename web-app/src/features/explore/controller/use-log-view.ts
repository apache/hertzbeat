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

import { Grid } from 'antd';
import { useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import {
  readLogDisplayPreferences,
  writeLogDisplayPreferences,
  type ExploreLogDisplayPreferences
} from '../model/explore-log-display-preferences';
import { DEFAULT_LOG_COLUMNS, type LogColumn } from '../model/explore-log-columns';
import { encodeLogView, parseLogView, resolveLogRowHeight, type LogView } from '@/platform/perses';
import {
  logColumnDisplayPreferences,
  logViewDisplayPreferences,
  normalizeLogViewPreferenceChange,
  logViewTimeColumns
} from '../model/log-view-display-preferences';
import type { LogExploreQuery } from '../model/explore-query';
export function useLogView(
  query: LogExploreQuery,
  onChange: (encoded: string) => void,
  availableColumns: LogColumn[] = []
) {
  const { preferences: savedPreferences, save } = useLogDisplayDefaults();
  const compact = Grid.useBreakpoint().lg === false;
  const defaults = defaultView(savedPreferences, availableColumns, compact);
  const [rejected, setRejected] = useState(false);
  const parsed = readView(query.logView, defaults);
  const view = parsed ?? defaults;
  const preferences = logViewDisplayPreferences(view);
  const timeIndex = view.columns.findIndex(column => column.kind === 'time');
  const timePlacement =
    timeIndex < 0 ? savedPreferences.hiddenTime : { index: timeIndex, width: view.columns[timeIndex]?.width };
  const persist = (preferences: ExploreLogDisplayPreferences) =>
    save(!preferences.showTime && timePlacement ? { ...preferences, hiddenTime: timePlacement } : preferences);
  const publish = (next: LogView) => {
    try {
      const encoded = encodeLogView(next);
      setRejected(false);
      onChange(encoded);
      return true;
    } catch {
      setRejected(true);
      return false;
    }
  };
  return {
    invalid: parsed === undefined,
    rejected,
    reset: () => publish(defaults),
    preferences,
    onPreferencesChange: (preferences: ExploreLogDisplayPreferences) => {
      const next = normalizeLogViewPreferenceChange(view, preferences, timePlacement);
      if (publish(next.view)) persist(next.preferences);
    },
    logColumns: {
      columns: view.columns,
      onColumnsChange: (columns: LogColumn[]) => {
        if (!publish({ ...view, columns })) return;
        persist(logColumnDisplayPreferences(preferences, columns));
      }
    }
  };
}

function useLogDisplayDefaults() {
  const { session } = useSession();
  const scope =
    session?.authenticated && session.username && session.workspaceId
      ? { workspaceId: session.workspaceId, username: session.username }
      : undefined;
  const scopeKey = scope ? JSON.stringify([scope.workspaceId, scope.username]) : undefined;
  const [storedDefaults, setStoredDefaults] = useState(() => ({
    scopeKey,
    preferences: readLogDisplayPreferences(scope)
  }));
  if (storedDefaults.scopeKey !== scopeKey) {
    setStoredDefaults({ scopeKey, preferences: readLogDisplayPreferences(scope) });
  }
  const preferences =
    storedDefaults.scopeKey === scopeKey ? storedDefaults.preferences : readLogDisplayPreferences(scope);
  return {
    preferences,
    save: (updated: ExploreLogDisplayPreferences) => {
      writeLogDisplayPreferences(updated, scope);
      setStoredDefaults({ scopeKey, preferences: updated });
    }
  };
}

function readView(value: string | undefined, defaults: LogView) {
  if (value === undefined) return defaults;
  try {
    return parseLogView(value);
  } catch {
    return undefined;
  }
}
function defaultView(
  preferences: ExploreLogDisplayPreferences,
  availableColumns: LogColumn[],
  compact: boolean
): LogView {
  const host = availableColumns.find(
    column => column.kind === 'field' && column.scope === 'resource' && column.path.join('.') === 'host.name'
  );
  const defaultColumns: LogColumn[] = compact
    ? [{ kind: 'time' }, { kind: 'message' }, { kind: 'severity' }, { kind: 'service' }]
    : DEFAULT_LOG_COLUMNS;
  const columns =
    preferences.columnOrder ?? defaultColumns.map(column => (column.kind === 'severity' && host ? host : column));
  return {
    version: 1,
    density: preferences.density,
    wrap: preferences.wrap,
    rowHeight: resolveLogRowHeight(preferences),
    contentDisplay: preferences.contentDisplay ?? 'message',
    showContent: preferences.showContent ?? true,
    standardizeHeaders: preferences.standardizeHeaders ?? true,
    showTimeline: preferences.showTimeline ?? true,
    columns: logViewTimeColumns(columns, preferences.showTime)
  };
}
