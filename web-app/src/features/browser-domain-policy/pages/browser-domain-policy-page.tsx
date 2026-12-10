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
import { Alert, Button, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { OperationalPage, OperationalPageHeader, OperationalResultRegion } from '@/shared/operational-page';
import { DomainRuleEditor } from '../components/domain-rule-editor';
import { DomainRuleTable } from '../components/domain-rule-table';
import { useDomainRules } from '../controller/use-domain-rules';
import { domainFailureKey } from '../model/domain-policy';

export function BrowserDomainPolicyPage() {
  const { t } = useTranslation();
  const state = useDomainRules();
  const available = state.kind === 'empty' || state.kind === 'ready';
  return (
    <OperationalPage>
      <OperationalPageHeader
        title={t('browserDomain.rules.title')}
        actions={
          <Space>
            <Button onClick={state.refresh} disabled={state.busy || !state.canRefresh} loading={state.refreshing}>
              {t('common.refresh')}
            </Button>
            <Button type="primary" disabled={!available || state.busy} onClick={() => state.open()}>
              {t('browserDomain.rules.add')}
            </Button>
          </Space>
        }
      />
      <Typography.Text type="secondary">{t('browserDomain.rules.networkBoundary')}</Typography.Text>
      {state.error && !state.editor && <Alert type="error" message={t(domainFailureKey(state.error))} />}
      <OperationalResultRegion>
        <DomainRuleTable state={state} />
      </OperationalResultRegion>
      {state.editor && (
        <DomainRuleEditor
          key={state.editor.origin || 'new'}
          value={state.editor}
          busy={state.busy}
          error={state.error}
          close={state.close}
          save={state.save}
        />
      )}
    </OperationalPage>
  );
}
