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

import { useRef } from 'react';
import { Button, Checkbox, Input, type InputRef, Select } from 'antd';
import { SearchOutlined, PlusOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import type { SavedQueriesViewModel, SavedQueryGroup } from '../model/explore-saved-query-view-model';
import { savedViewSortOptions } from '../model/explore-saved-view-directory';

import { ViewsRailEditor } from './explore-logs-view-editor';
import styles from './explore-logs-saved-views.module.css';

type FilterProps = {
  model: SavedQueriesViewModel;
  group: SavedQueryGroup | undefined;
  search: string;
  setSearch: (value: string) => void;
  preferences: NonNullable<SavedQueriesViewModel['directoryPreferences']>;
};
export function ViewsRailHeader({ quick, ...props }: FilterProps & { quick: boolean }) {
  const { model } = props;
  const { t } = useTranslation();
  return (
    <div className={styles.railTop}>
      {!quick && model.editor ? (
        <ViewsRailEditor model={model} />
      ) : (
        <>
          {!quick && (
            <Button
              className={styles.saveNew ?? ''}
              type="primary"
              icon={<PlusOutlined aria-hidden />}
              disabled={!model.canWrite || model.saveBlocked || model.busy}
              onClick={() => model.begin(model.active ? 'copy' : 'create')}
            >
              {t('exploreSaved.saveNewView')}
            </Button>
          )}
          <SavedViewFilters {...props} />
        </>
      )}
    </div>
  );
}

function SavedViewFilters({ model, group, search, setSearch, preferences }: FilterProps) {
  const { t } = useTranslation();
  const filter = useRef<InputRef>(null);
  const retry = group?.retry;
  return (
    <>
      <Input
        ref={filter}
        allowClear
        prefix={<SearchOutlined aria-hidden />}
        placeholder={t('exploreSaved.filterViews')}
        aria-label={t('exploreSaved.filterViews')}
        value={search}
        onChange={event => setSearch(event.target.value)}
      />
      <Select
        aria-label={t('exploreSaved.sort')}
        value={preferences.sort}
        options={savedViewSortOptions.map(value => ({ value, label: t(`exploreSaved.sortOptions.${value}`) }))}
        onChange={value => model.setDirectorySort?.(value)}
      />
      <Checkbox
        checked={preferences.onlyMine}
        disabled={!model.username}
        onChange={event => model.setOnlyMine?.(event.target.checked)}
      >
        {t('exploreSaved.onlyMine')}
      </Checkbox>
      {retry && (
        <Button
          onClick={() => {
            filter.current?.focus();
            retry();
          }}
        >
          {t('common.retry')}
        </Button>
      )}
    </>
  );
}
