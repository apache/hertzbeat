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
import { Button, Empty, Popconfirm, Space, Table, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ColumnsType } from 'antd/es/table';
import type { TFunction } from 'i18next';
import type { Credential } from '../model/credential-contract';
type ListProps = {
  items: Credential[];
  loading: boolean;
  search: string;
  busy: boolean;
  canEdit: boolean;
  edit: (value: Credential) => void;
  revoke: (value: Credential) => Promise<void>;
  targets: (value: Credential) => void;
};
export function CredentialList(props: ListProps) {
  const { t, i18n } = useTranslation();
  return (
    <Table<Credential>
      size="middle"
      rowKey="id"
      loading={props.loading}
      pagination={false}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('credentials.empty')} /> }}
      dataSource={props.items.filter(row =>
        `${row.name} ${row.targetOrigin} ${row.bindings?.map(item => item.targetOrigin).join(' ') ?? ''}`
          .toLowerCase()
          .includes(props.search.toLowerCase())
      )}
      columns={credentialColumns(props, t, i18n.language)}
    />
  );
}
function credentialColumns(state: ListProps, t: TFunction, locale: string): ColumnsType<Credential> {
  return [
    {
      title: t('credentials.name'),
      render: (_, row) => (
        <Space direction="vertical" size={0}>
          <Typography.Text strong>{row.name}</Typography.Text>
          <Typography.Text type="secondary">
            {t('credentials.webLogin')} · v{row.version}
          </Typography.Text>
        </Space>
      )
    },
    { title: t('credentials.username'), dataIndex: 'accountMask' },
    {
      title: t('credentials.targets'),
      render: (_, row) => (
        <Button type="link" onClick={() => state.targets(row)}>
          {t('credentials.targetCount', {
            count: (row.bindings?.filter(item => !item.revoked).length ?? 0) + (row.targetOrigin ? 1 : 0)
          })}
        </Button>
      )
    },
    {
      title: t('credentials.status'),
      render: (_, row) => (
        <Tag color={row.revoked ? 'default' : 'green'}>
          {t(row.revoked ? 'credentials.revoked' : 'credentials.active')}
        </Tag>
      )
    },
    {
      title: t('credentials.updated'),
      render: (_, row) =>
        new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(row.updatedAt)
    },
    {
      title: t('common.actions'),
      render: (_, row) => (
        <Space>
          <Button type="link" disabled={row.revoked || state.busy || !state.canEdit} onClick={() => state.edit(row)}>
            {t('common.edit')}
          </Button>
          <Popconfirm
            title={t('credentials.revokeConfirm')}
            onConfirm={() => {
              void state.revoke(row);
            }}
          >
            <Button type="link" danger disabled={row.revoked || state.busy}>
              {t('credentials.revoke')}
            </Button>
          </Popconfirm>
        </Space>
      )
    }
  ];
}
