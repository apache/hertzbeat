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
import { Button, Table, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import type { SharedVariable } from '../model/shared-variable';
export function SharedVariableList({
  items,
  loading,
  edit,
  search
}: {
  items: SharedVariable[];
  loading: boolean;
  edit: (value: SharedVariable) => void;
  search: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <Table<SharedVariable>
      rowKey="id"
      loading={loading}
      dataSource={items.filter(item => item.name.toLowerCase().includes(search.toLowerCase()))}
      pagination={{ pageSize: 20 }}
      locale={{ emptyText: t('sharedVariables.empty') }}
      columns={[
        {
          title: t('sharedVariables.name'),
          dataIndex: 'name',
          render: (name: string, item) => (
            <>
              <strong>{name}</strong> <Tag>v{item.version}</Tag>
            </>
          )
        },
        {
          title: t('sharedVariables.type'),
          dataIndex: 'type',
          render: (type: string) => t(`sharedVariables.types.${type}`)
        },
        {
          title: t('sharedVariables.value'),
          dataIndex: 'valueJson',
          ellipsis: true,
          render: (json: string) => String(JSON.parse(json))
        },
        {
          title: t('sharedVariables.updated'),
          dataIndex: 'updatedAt',
          render: (time: number) =>
            new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(time)
        },
        {
          title: t('common.actions'),
          key: 'action',
          render: (_, item) => (
            <Button type="link" onClick={() => edit(item)}>
              {t('common.edit')}
            </Button>
          )
        }
      ]}
    />
  );
}
