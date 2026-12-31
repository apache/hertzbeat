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

import { Button, Form, Input, Typography } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalFormDetails, OperationalStatePanel } from '@/shared/operational-page';
import formLayout from '@/shared/operational-page/operational-form.module.css';

import type { PublicAccessConfigDraft } from '../model/public-access-config-model';
import { SystemConfigActions } from './system-config-editor';
import { ServerOtlpFields } from './server-otlp-fields';
import styles from './system-config-editor.module.css';

type PublicAccessConfigSectionState =
  | { kind: 'loading' }
  | { kind: 'unavailable' | 'invalid' }
  | {
      kind: 'ready';
      current: PublicAccessConfigDraft;
      dirty: boolean;
      saving: boolean;
      valid: boolean;
    };

type PublicAccessConfigSectionActions = {
  discard: () => unknown;
  retry: () => unknown;
  save: () => unknown;
  update: (field: keyof PublicAccessConfigDraft, value: string) => void;
};

export function PublicAccessConfigSection({
  canConfigure,
  intakeOnly = false,
  state,
  actions
}: {
  canConfigure: boolean;
  intakeOnly?: boolean;
  state: PublicAccessConfigSectionState;
  actions: PublicAccessConfigSectionActions;
}) {
  const { t } = useTranslation();

  return (
    <section className={styles.section} aria-labelledby={intakeOnly ? undefined : 'public-access-config-title'}>
      {!intakeOnly && (
        <header className={styles.sectionHeading}>
          <Typography.Title id="public-access-config-title" level={3}>
            {t('systemConfig.publicAccess.title')}
          </Typography.Title>
        </header>
      )}
      {state.kind === 'loading' && (
        <OperationalStatePanel kind="loading" title={t('systemConfig.publicAccess.loading')} presentation="quiet" />
      )}
      {(state.kind === 'unavailable' || state.kind === 'invalid') && (
        <OperationalStatePanel
          kind={state.kind === 'invalid' ? 'error' : 'unavailable'}
          title={t(`systemConfig.publicAccess.${state.kind}`)}
          action={
            <Button size="small" onClick={actions.retry}>
              {t('common.retry')}
            </Button>
          }
          presentation="quiet"
        />
      )}
      {state.kind === 'ready' && (
        <PublicAccessReadySection intakeOnly={intakeOnly} canConfigure={canConfigure} state={state} actions={actions} />
      )}
    </section>
  );
}

function PublicAccessReadySection({
  canConfigure,
  intakeOnly = false,
  state,
  actions
}: {
  canConfigure: boolean;
  intakeOnly?: boolean;
  state: Extract<PublicAccessConfigSectionState, { kind: 'ready' }>;
  actions: PublicAccessConfigSectionActions;
}) {
  const { t } = useTranslation();
  const { current } = state;
  return (
    <Form<PublicAccessConfigDraft>
      component="div"
      layout="vertical"
      name="public-access"
      className={formLayout.form}
      disabled={!canConfigure || state.saving}
      fields={Object.entries(current).map(([name, value]) => ({ name, value }))}
      onValuesChange={(changed: Partial<PublicAccessConfigDraft>) => {
        for (const field of Object.keys(changed) as (keyof PublicAccessConfigDraft)[]) {
          actions.update(field, changed[field] ?? '');
        }
      }}
    >
      {!intakeOnly && (
        <Form.Item
          name="publicBaseUrl"
          label={t('systemConfig.publicAccess.publicBaseUrl')}
          extra={t('systemConfig.publicAccess.publicBaseUrlHelp')}
        >
          <Input />
        </Form.Item>
      )}
      {intakeOnly ? (
        <ServerOtlpFields current={current} onUpdate={actions.update} />
      ) : (
        <OtlpOverrideFields current={current} onUpdate={actions.update} />
      )}
      <SystemConfigActions
        {...state}
        valid={
          state.valid &&
          (!intakeOnly || Boolean(current.serverOtlpHttpEndpoint.trim() || current.serverOtlpGrpcEndpoint.trim()))
        }
        canConfigure={canConfigure}
        locked={state.saving}
        onSave={actions.save}
        onDiscard={actions.discard}
      />
    </Form>
  );
}

function OtlpOverrideFields({ current, onUpdate }: React.ComponentProps<typeof ServerOtlpFields>) {
  const { t } = useTranslation();
  const [showOverrides, setShowOverrides] = useState(() =>
    Boolean(current.serverOtlpHttpEndpoint || current.serverOtlpGrpcEndpoint)
  );
  return (
    <OperationalFormDetails
      label={t('systemConfig.publicAccess.advancedTitle')}
      open={showOverrides}
      onOpenChange={setShowOverrides}
    >
      <ServerOtlpFields current={current} onUpdate={onUpdate} />
    </OperationalFormDetails>
  );
}
