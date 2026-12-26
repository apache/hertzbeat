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

import { Button, Drawer } from 'antd';
import { lazy, Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLogAdministratorIdentity } from '../controller/use-log-preference-scope';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogExploreQuery } from '../model/explore-query';
type Bounds = { start: number; end: number };

const SearchForm = lazy(async () => ({ default: (await import('./federated-log-search-form')).SearchForm }));

export function FederatedLogSearch({
  query,
  applied
}: {
  query: LogExploreQuery;
  applied: ExactTimeWindow | undefined;
}) {
  const start = query.start ?? applied?.from;
  const end = query.end ?? applied?.to;
  const trigger = useRef<HTMLButtonElement | HTMLAnchorElement>(null);
  const [window, setWindow] = useState<Bounds>();
  const identity = useLogAdministratorIdentity();
  const { t } = useTranslation();
  if (!identity || start == null || end == null) return null;
  return (
    <>
      <Button ref={trigger} onClick={() => setWindow({ start, end })}>
        {t('logFederation.title')}
      </Button>
      {window && (
        <Drawer
          title={t('logFederation.title')}
          open
          onClose={() => {
            setWindow(undefined);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
          size="large"
        >
          <Suspense fallback={<span role="status">{t('common.loading')}</span>}>
            <SearchForm key={identity} bounds={window} identity={identity} />
          </Suspense>
        </Drawer>
      )}
    </>
  );
}
