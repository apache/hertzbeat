/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import { Button, Space } from 'antd';
import { useTranslation } from 'react-i18next';

import type { TopologyPageActions } from '../model/topology-page-contract';
import type { TopologyQuery } from '../model/topology-model';

type Props = {
  query: TopologyQuery | undefined;
  nextCursor: string | undefined;
  changeScope: TopologyPageActions['changeScope'];
};

export function TopologyRelationPagination({ query, nextCursor, changeScope }: Props) {
  const { t } = useTranslation();
  if (!query?.after && !nextCursor) return null;

  return (
    <Space wrap>
      {query?.after && (
        <Button onClick={() => changeScope({ after: undefined })}>{t('topology.detail.firstBatch')}</Button>
      )}
      {nextCursor && (
        <Button onClick={() => changeScope({ after: nextCursor, window: query?.window })}>
          {t('topology.detail.loadRelations')}
        </Button>
      )}
    </Space>
  );
}
