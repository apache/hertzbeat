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

import { Button, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import type { InstrumentationDraft } from '../model/instrumentation-flow';
import { launchTarget } from '../model/instrumentation-launch';
import { senderSignals } from '../model/instrumentation-guided-flow';
import { SIGNALS, type CatalogResponse, type SourceEntry } from '../model/instrumentation-v2-contract';
import { sourceRoute, translateBackend } from './instrumentation-i18n';
import { InstrumentationSourceIcon } from './instrumentation-source-icon';
import styles from './instrumentation-source-directory.module.css';

export function InstrumentationSelection({
  catalog,
  draft,
  destination,
  edit
}: {
  catalog: CatalogResponse;
  draft: InstrumentationDraft;
  destination?: boolean;
  edit?: { disabled: boolean; onClick: () => void };
}) {
  const { t } = useTranslation();
  const source = catalog.sources.find(entry => entry.id === draft.sourceId);
  if (!source) return null;
  const recipe = catalog.recipes.find(
    entry => entry.id === draft.recipeId || (draft.method === 'ebpf' && entry.id === 'go_ebpf_preview')
  );
  const signals = senderSignals(
    recipe?.signals ?? source.signals,
    draft.language,
    draft.environment,
    draft.platform,
    recipe?.previewPlatforms
  );

  return (
    <div
      className={styles.selection}
      {...(edit ? { role: 'complementary', 'aria-label': t('instrumentation.v2.selection') } : {})}
    >
      <SelectionHeading draft={draft} source={source} showRoute={!destination && !edit} />
      {edit ? (
        <>
          <ScopeSummary service={draft.service} />
          <Button data-hb-action onClick={edit.onClick} disabled={edit.disabled}>
            {t('common.edit')}
          </Button>
        </>
      ) : (
        <>
          <SignalTags signals={signals} />
          <PlatformPreview platform={draft.platform} platforms={recipe?.previewPlatforms} />
          {!destination && (
            <Typography.Text className={styles.boundary!} type="secondary">
              {draft.method === 'ebpf'
                ? t('instrumentation.instructions.prepare.ebpf')
                : source.id === 'other_languages'
                  ? t('instrumentation.v2.directory.instrumented')
                  : translateBackend(t, source.descriptionKey)}
            </Typography.Text>
          )}
        </>
      )}
    </div>
  );
}

function PlatformPreview({ platform, platforms }: { platform: string | undefined; platforms: string[] | undefined }) {
  const { t } = useTranslation();
  if (!platform || !platforms?.includes(platform)) return null;
  return (
    <Typography.Text type="warning" data-platform-preview role="status">
      {t('instrumentation.field.platformPreview')}
    </Typography.Text>
  );
}

function SignalTags({ signals }: { signals: SourceEntry['signals'] }) {
  const { t } = useTranslation();
  return (
    <div className={styles.signals}>
      {SIGNALS.filter(signal => signals[signal] !== 'unsupported').map(signal => (
        <Tag
          key={signal}
          data-source-signal={signal}
          data-capability={signals[signal]}
          {...(signals[signal] === 'preview' ? { color: 'warning' } : {})}
        >
          {t(`instrumentation.signal.${signal}`)}
          {signals[signal] === 'preview' && ' · ' + t('instrumentation.capability.preview')}
        </Tag>
      ))}
    </div>
  );
}

export function ScopeSummary({ service }: { service: InstrumentationDraft['service'] }) {
  const { t } = useTranslation();
  const fields = [
    ['serviceName', service.name],
    ['serviceNamespace', service.namespace],
    ['serviceEnvironment', service.environment],
    ['serviceInstanceId', service.serviceInstanceId],
    ['endpoint', service.endpoint]
  ] as const;
  return (
    <dl className={styles.scope}>
      {fields.map(([field, value]) =>
        value?.trim() ? (
          <div key={field}>
            <dt>{t(`instrumentation.field.${field}`)}</dt>
            <dd>{value.trim()}</dd>
          </div>
        ) : null
      )}
    </dl>
  );
}

function selectionDetails(t: ReturnType<typeof useTranslation>['t'], draft: InstrumentationDraft, source: SourceEntry) {
  const details = (['framework', 'method', 'environment'] as const)
    .filter(
      key =>
        draft[key] &&
        draft[key] !== 'generic' &&
        !(key === 'method' && source.id === 'other_languages') &&
        (key !== 'framework' || draft[key] !== draft.language)
    )
    .map(key => t(`instrumentation.${key}.${draft[key]}`, { defaultValue: draft[key] }));
  const launch = draft.recipeId && launchTarget(draft.recipeId, draft.parameters, draft.environment);
  if (launch) details.push(t(`instrumentation.launch.mode.${launch.mode}`));
  return details;
}

function SelectionHeading({
  draft,
  source,
  showRoute
}: {
  draft: InstrumentationDraft;
  source: SourceEntry;
  showRoute: boolean;
}) {
  const { t } = useTranslation();
  const details = selectionDetails(t, draft, source);
  return (
    <div className={styles.current}>
      <InstrumentationSourceIcon source={source} />
      <div>
        <Typography.Title level={2}>{translateBackend(t, source.labelKey)}</Typography.Title>
        {showRoute && <div className={styles.route}>{sourceRoute(t, source.id)}</div>}
        {details.length > 0 && <Typography.Text type="secondary">{details.join(' · ')}</Typography.Text>}
      </div>
    </div>
  );
}
