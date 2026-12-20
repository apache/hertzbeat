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

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { loadEntities } from '../api/entity-api';
import { readEntityQuery } from '../model/entity-query';
import { entityQueryKeys } from './entity-query-keys';

export function useCatalogServiceOptions(enabled: boolean) {
  const [search, setSearch] = useState('');
  const query = readEntityQuery(new URLSearchParams({ type: 'service', search, pageSize: '50' }));
  const result = useQuery({
    queryKey: entityQueryKeys.list(JSON.stringify(query)),
    enabled,
    retry: false,
    queryFn: ({ signal }) => loadEntities(query, signal)
  });
  return {
    search: setSearch,
    loading: result.isFetching,
    failed: result.isError,
    refetch: () => void result.refetch(),
    options:
      result.data?.content.map(entity => ({
        value: entity.id,
        label: [entity.namespace, entity.displayName || entity.name].filter(Boolean).join(' / ')
      })) ?? []
  };
}
