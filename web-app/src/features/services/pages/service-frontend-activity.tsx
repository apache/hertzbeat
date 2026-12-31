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

import { useTranslation } from 'react-i18next';
import { FrontendActivityFilters } from '../components/frontend-activity-filters';
import { FrontendImpactResults } from '../components/frontend-impact-results';
import { useServiceFrontendActivity } from '../controller/use-service-frontend-activity';
import type { ServicesViewModel } from '../model/services-model';
import section from '../components/observed-service.module.css';

export function ServiceFrontendActivitySection({
  state,
  workspaceId
}: {
  state: Pick<ServicesViewModel, 'query'>;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const { available, selection, select, result } = useServiceFrontendActivity(state, workspaceId);
  if (!available) return null;
  const data = result.kind === 'ready' ? result.data : undefined;
  return (
    <details className={section.evidenceSection} open={Boolean(selection)}>
      <summary
        onClick={event => {
          event.preventDefault();
          select(selection ? undefined : {});
        }}
      >
        {t('services.frontendActivity.title')}
      </summary>
      {selection && (
        <>
          <FrontendActivityFilters selection={selection} facets={data?.facets} select={select} />
          {data ? (
            <FrontendImpactResults data={data} query={state.query} />
          ) : (
            <p role="status">{t('services.state.' + result.kind)}</p>
          )}
        </>
      )}
    </details>
  );
}
