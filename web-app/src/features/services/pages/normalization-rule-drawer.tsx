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

import { Button, Drawer } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import type { NormalizationPolicy } from '../model/otlp-normalization';
import {
  normalizationFailure,
  useNormalizationDraft,
  useNormalizationPolicy
} from '../controller/use-normalization-policy';
import { IntegrationOverridePanel } from './integration-override-panel';
import { NormalizationPreviewPanel } from './normalization-preview';
import { NormalizationRuleBody } from '../components/normalization-rule-body';
import type { PolicyRule } from '../components/normalization-rule-editor';
import { NormalizationSaveActions } from '../components/normalization-save-actions';

export function NormalizationRuleDrawer({ query, close }: { query: ServicesQuery; close: () => void }) {
  const { t } = useTranslation();
  const [generation, setGeneration] = useState(0);
  const policy = useNormalizationPolicy(generation);

  if (policy.data) {
    return (
      <NormalizationWorkspace
        key={generation}
        initial={policy.data}
        query={query}
        close={close}
        reload={() => setGeneration(current => current + 1)}
      />
    );
  }
  return (
    <Drawer open width="min(940px, 100vw)" onClose={close} title={t('otlpNormalization.title')}>
      {policy.isError ? (
        <>
          <p role="alert">{t('otlpNormalization.' + normalizationFailure(policy.error))}</p>
          <Button onClick={() => void policy.refetch()}>{t('common.retry')}</Button>
        </>
      ) : (
        <p role="status">{t('common.loading')}</p>
      )}
    </Drawer>
  );
}

type WorkspaceProps = {
  initial: NormalizationPolicy;
  query: ServicesQuery;
  close: () => void;
  reload: () => void;
};

function NormalizationWorkspace({ initial, query, close, reload }: WorkspaceProps) {
  const { t } = useTranslation();
  const { draft, dirty, saved, save, conflicted, change } = useNormalizationDraft(initial);
  const [editor, edit] = useState<PolicyRule>();
  const busy = save.isPending;
  const [tab, setTab] = useState('renames');
  return (
    <Drawer
      open
      width="min(940px, 100vw)"
      onClose={() => !busy && close()}
      closable={!busy}
      maskClosable={!dirty && !editor}
      keyboard={!busy}
      title={t('otlpNormalization.title')}
      footer={
        <NormalizationSaveActions
          saved={saved}
          busy={busy}
          blocked={!dirty || Boolean(editor) || conflicted}
          failure={save.isError ? normalizationFailure(save.error) : undefined}
          conflicted={conflicted}
          reload={reload}
          close={close}
          save={() => save.mutate(draft)}
        />
      }
    >
      <NormalizationRuleBody
        draft={draft}
        busy={busy}
        editor={editor}
        edit={edit}
        change={change}
        tab={tab}
        setTab={setTab}
        overrides={
          <IntegrationOverridePanel
            query={query}
            policy={draft.integrationOverrides}
            disabled={busy}
            change={integrationOverrides => change({ ...draft, integrationOverrides })}
          />
        }
      />
      {tab !== 'integrations' && (
        <NormalizationPreviewPanel
          key={JSON.stringify([query.start, query.end, query.search, query.environmentFilter])}
          window={servicesExactWindow(query)}
          timeZone={query.timeZone}
          search={query.search}
          environment={query.environmentFilter}
          disabled={busy || Boolean(editor)}
          policy={draft}
        />
      )}
    </Drawer>
  );
}
