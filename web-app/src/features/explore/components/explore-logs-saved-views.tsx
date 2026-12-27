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

import { useMemo, useState } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';

import type { SavedQueryRecord } from '../model/explore-saved-query-model';
import {
  pendingSavedViewChanges,
  type SavedQueriesViewModel,
  type SavedQueryGroup
} from '../model/explore-saved-query-view-model';
import { SavedQueryOriginal } from './explore-saved-query-original';
import { ViewsRailHeader } from './saved-view-list-header';
import { SavedViewRow } from './explore-logs-view-row';
import { orderSavedViews } from '../model/explore-saved-view-directory';
import styles from './explore-logs-saved-views.module.css';
import { ExploreViewTrigger } from './explore-view-trigger';
import { savedViewTriggerLabel } from './saved-view-trigger-label';
import { dismissViews } from './dismiss-logs-views';
import { DefaultViewRow } from './explore-logs-default-view-row';

const defaultDirectoryPreferences = { sort: 'default' as const, onlyMine: false, favoriteKeys: [], recentKeys: [] };

export function ExploreLogsViewTrigger({ model }: { model: SavedQueriesViewModel }) {
  const { t } = useTranslation();
  const activeLabel = savedViewTriggerLabel(model, t);
  return (
    <div className={styles.triggerBar}>
      <ExploreViewTrigger
        id="explore-logs-views-trigger"
        aria-controls="explore-logs-views"
        aria-expanded={model.open}
        title={activeLabel}
        onClick={() => model.setOpen(!model.open)}
        onKeyDown={event => dismissViews(event, model)}
      >
        {activeLabel}
      </ExploreViewTrigger>
      {model.activeChanged && (
        <Button
          className={styles.triggerSave ?? ''}
          type="link"
          disabled={!model.canWrite || model.saveBlocked || model.busy || Boolean(model.editor)}
          onClick={() => void model.updateActive?.()}
        >
          {t('exploreSaved.saveChanges')}
        </Button>
      )}
    </div>
  );
}

export function ExploreLogsViewsRail({ model }: { model: SavedQueriesViewModel }) {
  return <SignalViewList model={model} />;
}

export function SignalViewList({ model, quick = false }: { model: SavedQueriesViewModel; quick?: boolean }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [inspected, setInspected] = useState<SavedQueryRecord>();
  const group = model.groups.find(item => item.signal === model.query.signal);
  const preferences = useMemo(
    () => model.directoryPreferences ?? defaultDirectoryPreferences,
    [model.directoryPreferences]
  );
  const records = useMemo(() => {
    const filtered = group?.records.filter(
      record =>
        (!preferences.onlyMine || Boolean(model.username && record.creator === model.username)) &&
        `${record.label} ${record.description ?? ''}`.toLowerCase().includes(search.trim().toLowerCase())
    );
    return filtered ? orderSavedViews(filtered, preferences) : undefined;
  }, [group?.records, model.username, preferences, search]);
  const pendingChanges = pendingSavedViewChanges(model);
  if (!quick && !model.open) return null;
  return (
    <>
      <aside
        id={quick ? undefined : 'explore-logs-views'}
        className={quick ? styles.quickRail : styles.rail}
        aria-label={t('exploreSaved.views')}
        onKeyDown={quick ? undefined : event => dismissViews(event, model)}
      >
        <ViewsRailHeader
          group={group}
          quick={quick}
          model={model}
          search={search}
          setSearch={setSearch}
          preferences={preferences}
        />
        <SavedViewFeedback quick={quick} model={model} />
        <div className={styles.list}>
          {!search && <DefaultViewRow showSave={!quick} model={model} pendingChanges={pendingChanges} />}
          <ViewsRailList group={group} records={records} model={model} inspect={quick ? undefined : setInspected} />
        </div>
      </aside>
      <SavedQueryOriginal record={inspected} onClose={() => setInspected(undefined)} />
    </>
  );
}

function SavedViewFeedback({ quick, model }: { quick: boolean; model: SavedQueriesViewModel }) {
  const { t } = useTranslation();
  return (
    <>
      {!quick && model.dirty && <p role="status">{t('exploreSaved.applyFirst')}</p>}
      {model.error && <p role="alert">{t(`exploreSaved.${model.error}`)}</p>}
      {!quick && model.activeUnavailable && !model.activeLoading && (
        <p role="alert">{t('exploreSaved.activeUnavailable')}</p>
      )}
    </>
  );
}

function ViewsRailList({
  group,
  records,
  model,
  inspect
}: {
  group: SavedQueryGroup | undefined;
  records: SavedQueryRecord[] | undefined;
  model: SavedQueriesViewModel;
  inspect: ((record: SavedQueryRecord) => void) | undefined;
}) {
  const { t } = useTranslation();
  if (group?.state !== 'ready') return <p role="status">{t(`exploreSaved.states.${group?.state ?? 'loading'}`)}</p>;
  if (!records?.length) return <p role="status">{t('explore.savedDirectory.noMatches')}</p>;
  return records.map(record => (
    <SavedViewRow
      key={record.viewKey}
      record={record}
      model={model}
      inspect={inspect}
      favorite={Boolean(model.directoryPreferences?.favoriteKeys.includes(record.viewKey))}
    />
  ));
}
