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

import { Button, Input, Select, Space } from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { OperationalCommandBar } from '@/shared/operational-page';
export type ModelCreateAction = { label: string; run: () => void; disabled?: boolean };
type ToolbarProps = {
  search: string;
  setSearch: (value: string) => void;
  capability: string | undefined;
  setCapability: (value: string | undefined) => void;
  reload: () => void;
  busy: boolean;
  createAction: ModelCreateAction;
};
export function ModelToolbar({
  search,
  setSearch,
  capability,
  setCapability,
  reload,
  busy,
  createAction
}: ToolbarProps) {
  const { t } = useTranslation();
  return (
    <OperationalCommandBar
      primary={
        <ModelFilters search={search} setSearch={setSearch} capability={capability} setCapability={setCapability} />
      }
      secondary={
        <Space wrap>
          <Button icon={<ReloadOutlined />} onClick={reload} aria-label={t('common.refresh')} />
          <Button
            type="primary"
            icon={<PlusOutlined aria-hidden />}
            onClick={createAction.run}
            disabled={busy || createAction.disabled === true}
          >
            {createAction.label}
          </Button>
        </Space>
      }
    />
  );
}

function ModelFilters({
  search,
  setSearch,
  capability,
  setCapability
}: Pick<ToolbarProps, 'search' | 'setSearch' | 'capability' | 'setCapability'>) {
  const { t } = useTranslation();
  return (
    <Space wrap>
      <Input.Search
        aria-label={t('modelCenter.search')}
        placeholder={t('modelCenter.search')}
        allowClear
        value={search}
        onChange={event => setSearch(event.target.value)}
        style={{ width: 220, maxWidth: '100%' }}
      />
      <Select
        aria-label={t('modelCenter.capability')}
        placeholder={t('modelCenter.capability')}
        allowClear
        value={capability}
        onChange={setCapability}
        style={{ width: 150 }}
        options={['LANGUAGE', 'VISION'].map(value => ({ value, label: t(`modelCenter.${value.toLowerCase()}`) }))}
      />
    </Space>
  );
}
