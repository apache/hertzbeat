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

import { Space, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { TFunction } from 'i18next';
import type { ModelProfile, ModelVerificationRead } from '../model/model-contract';
import { ModelActions } from './model-profile-actions';
import { ModelVerificationStatus } from './model-verification-status';

type ColumnOptions = {
  t: TFunction;
  locale: string;
  read: ModelVerificationRead;
  edit: (profile: ModelProfile) => void;
  confirmTest: (profile: ModelProfile) => void;
  testing: string | undefined;
};
export function modelColumns({
  t,
  locale,
  read,
  edit,
  confirmTest,
  testing
}: ColumnOptions): ColumnsType<ModelProfile> {
  return [
    {
      title: t('modelCenter.name'),
      width: '25%',
      render: (_, row) => (
        <Space direction="vertical" size={2}>
          <Typography.Text strong>{row.name}</Typography.Text>
          <Typography.Text type="secondary">
            {row.model} · v{row.version}
          </Typography.Text>
        </Space>
      )
    },
    {
      title: t('modelCenter.connection'),
      width: '30%',
      render: (_, row) => (
        <Space direction="vertical" size={2}>
          <Typography.Text>{row.baseUrl}</Typography.Text>
          <Typography.Text type="secondary">
            {row.providerType} · {row.protocol ?? 'chat-completions'}
          </Typography.Text>
        </Space>
      )
    },
    {
      title: t('modelCenter.capability'),
      render: (_, row) => (
        <Space direction="vertical" size={2}>
          <Tag>{t(`modelCenter.${row.capability.toLowerCase()}`)}</Tag>
          {row.modelFamily && <Typography.Text type="secondary">{row.modelFamily}</Typography.Text>}
        </Space>
      )
    },
    {
      title: t('modelCenter.connectionStatus'),
      render: (_, row) => <ModelVerificationStatus profile={row} read={read} locale={locale} t={t} />
    },
    {
      title: t('common.actions'),
      render: (_, row) => <ModelActions row={row} edit={edit} confirmTest={confirmTest} testing={testing} t={t} />
    }
  ];
}
