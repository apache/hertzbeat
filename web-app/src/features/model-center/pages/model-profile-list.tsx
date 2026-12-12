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
import { Alert, App, Empty, Table } from 'antd';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { ModelToolbar, type ModelCreateAction } from '../components/model-profile-toolbar';
import type { ModelProfile, ModelVerificationRead } from '../model/model-contract';
import { modelColumns } from '../components/model-profile-columns';

type ListProps = {
  profiles: { isPending: boolean; data: ModelProfile[] | undefined };
  busy: boolean;
  createAction: ModelCreateAction;
  edit: (profile: ModelProfile | null) => void;
  reload: () => void;
  read: ModelVerificationRead;
  testing: string | undefined;
  test: (revision: string) => Promise<void>;
  testError: string | undefined;
};

function ProfileTable({
  profiles,
  rows,
  edit,
  read,
  testing,
  confirmTest,
  t,
  locale
}: {
  profiles: ListProps['profiles'];
  rows: ModelProfile[];
  edit: ListProps['edit'];
  read: ModelVerificationRead;
  testing: string | undefined;
  confirmTest: (profile: ModelProfile) => void;
  t: TFunction;
  locale: string;
}) {
  return (
    <Table<ModelProfile>
      size="middle"
      rowKey="revisionId"
      loading={profiles.isPending}
      dataSource={rows}
      pagination={false}
      locale={{
        emptyText: (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={t(profiles.data?.length ? 'modelCenter.empty' : 'modelCenter.noProfiles')}
          />
        )
      }}
      scroll={{ x: 860 }}
      columns={modelColumns({
        t,
        locale,
        read,
        edit,
        confirmTest,
        testing
      })}
    />
  );
}

export function ModelProfileList({ profiles, edit, read, testing, test, testError, ...tools }: ListProps) {
  const { t, i18n } = useTranslation();
  const { modal } = App.useApp();
  const [search, setSearch] = useState('');
  const [capability, setCapability] = useState<string>();
  const rows = useMemo(
    () =>
      (profiles.data ?? []).filter(
        row =>
          (!capability || row.capability === capability) &&
          `${row.name} ${row.model} ${row.baseUrl}`.toLowerCase().includes(search.toLowerCase())
      ),
    [profiles.data, capability, search]
  );
  const confirmTest = (profile: ModelProfile): void => {
    modal.confirm({
      title: t('modelCenter.test'),
      content: (
        <>
          <strong>
            {profile.name} · v{profile.version}
          </strong>
          <div>{t('modelCenter.testConfirm', { endpoint: profile.baseUrl })}</div>
        </>
      ),
      okText: t('modelCenter.test'),
      cancelText: t('common.cancel'),
      onOk: () => void test(profile.revisionId)
    });
  };
  return (
    <>
      <ModelToolbar
        search={search}
        setSearch={setSearch}
        capability={capability}
        setCapability={setCapability}
        {...tools}
      />
      {testError && (
        <Alert
          type="error"
          message={t(`modelCenter.errors.${testError}`, {
            defaultValue: t('modelCenter.errors.MODEL_TEST_UNAVAILABLE')
          })}
        />
      )}
      <ProfileTable
        profiles={profiles}
        rows={rows}
        edit={edit}
        read={read}
        testing={testing}
        confirmTest={confirmTest}
        t={t}
        locale={i18n.language}
      />
    </>
  );
}
