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
import { ServiceContextSection } from '../components/service-context';
import { ServiceFailureEvidence } from '../components/service-failure-evidence';
import { ServiceContextSettings } from '../components/service-context-settings';
import { ServiceVersionComparisonDrawer } from '../components/service-version-comparison';
import { useServiceContext, useServiceSettings } from '../controller/use-service-context';
import { useServiceVersionComparison } from '../controller/use-service-version-comparison';
import type { ReactNode } from 'react';
import type { ServiceTrendScope } from '../model/service-trend';
import type { MapSettings } from '../model/service-context';
import { comparableVersions } from '../model/service-version-comparison';

export type ServiceSettingsRequest = { scope: ServiceTrendScope; initial: MapSettings };
type Props = ServiceTrendScope & { children: ReactNode; edit: (request: ServiceSettingsRequest) => void };

/**
 * One service-context read for the selected node: failed calls, the dependency table passed as children,
 * then the supplementary context. The read status appears once, and the dependency table stays visible either way.
 */
export function ObservedServiceContext({ children, edit, ...scope }: Props) {
  const { t } = useTranslation();
  const { data, failure } = useServiceContext(scope);
  const context = failure ? undefined : data;
  const versions = comparableVersions(context?.versions.map(({ version }) => version) ?? []);
  const comparison = useServiceVersionComparison(scope, versions);
  return (
    <>
      {context ? (
        <ServiceFailureEvidence data={context} scope={scope} />
      ) : (
        <p role="status">{t('topology.evidence.' + (failure ?? 'loading'))}</p>
      )}
      {children}
      {context && (
        <ServiceContextSection
          data={context}
          scope={scope}
          compare={versions.length >= 2 ? comparison.open : undefined}
          edit={() => edit({ scope, initial: context.settings })}
        />
      )}
      {comparison.pair && (
        <ServiceVersionComparisonDrawer
          scope={scope}
          versions={versions}
          pair={comparison.pair}
          data={comparison.data}
          failure={comparison.failure}
          close={comparison.close}
          change={comparison.change}
          retry={comparison.retry}
        />
      )}
    </>
  );
}

export function ServiceSettingsEditor({ scope, initial, close }: ServiceSettingsRequest & { close: () => void }) {
  const { components, save, conflict, monitorChoices } = useServiceSettings(scope);
  return (
    <ServiceContextSettings
      initial={initial}
      monitorChoices={monitorChoices}
      options={components.isError ? [] : (components.data ?? [])}
      optionsFailed={components.isError}
      loading={components.isLoading}
      failure={save.isError}
      conflict={conflict}
      saving={save.isPending}
      close={close}
      save={settings => save.mutate(settings, { onSuccess: close })}
    />
  );
}
