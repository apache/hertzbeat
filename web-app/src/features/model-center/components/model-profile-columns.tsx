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

import { Button, Space, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import type { TFunction } from 'i18next';
import type { ModelProfile } from '../model/model-contract';

type ColumnOptions = { t: TFunction; edit: (profile: ModelProfile) => void };
export function modelColumns({ t, edit }: ColumnOptions): ColumnsType<ModelProfile> {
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
          {row.credentialRevoked && <Tag color="error">{t('modelCenter.revoked')}</Tag>}
          {row.modelFamily && <Typography.Text type="secondary">{row.modelFamily}</Typography.Text>}
        </Space>
      )
    },
    {
      title: t('common.actions'),
      render: (_, row) => (
        <Button size="small" onClick={() => edit(row)}>
          {t('modelCenter.revise')}
        </Button>
      )
    }
  ];
}
