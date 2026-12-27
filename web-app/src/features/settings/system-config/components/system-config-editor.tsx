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

import { Button, Form, Select } from 'antd';
import { useTranslation } from 'react-i18next';

import { OperationalFormActions, OperationalStatePanel } from '@/shared/operational-page';

import { systemLocales, type SystemConfigDraft, type SystemLocale } from '../model/system-config-model';
import formLayout from '@/shared/operational-page/operational-form.module.css';

type SystemConfigActionsProps = {
  canConfigure: boolean;
  dirty: boolean;
  locked: boolean;
  valid: boolean;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
};

type SystemConfigEditorProps = SystemConfigActionsProps & {
  current: SystemConfigDraft;
  timezoneOptions: Array<{ value: string; label: string }>;
  timezonesPending: boolean;
  timezonesFailed: boolean;
  onTimezoneRetry: () => void;
  onUpdate: <K extends keyof SystemConfigDraft>(field: K, value: SystemConfigDraft[K]) => void;
};

export function SystemConfigEditor(props: SystemConfigEditorProps) {
  const { t } = useTranslation();
  const { current } = props;
  return (
    <Form
      component="div"
      name="system-settings"
      layout="vertical"
      className={formLayout.form}
      disabled={!props.canConfigure || props.locked}
      fields={[
        { name: 'locale', value: current.locale || null },
        { name: 'timeZoneId', value: current.timeZoneId || null }
      ]}
    >
      <TimezoneFailure {...props} />
      <div className={formLayout.fields}>
        <Form.Item name="locale" label={t('systemConfig.locale.label')}>
          <Select<SystemLocale>
            options={systemLocales.map(locale => ({ value: locale, label: t(`systemConfig.locale.${locale}`) }))}
            onChange={value => props.onUpdate('locale', value)}
          />
        </Form.Item>
        <Form.Item name="timeZoneId" label={t('systemConfig.timezone.label')} extra={t('systemConfig.timezone.help')}>
          <Select<string>
            showSearch
            optionFilterProp="label"
            loading={props.timezonesPending}
            options={props.timezoneOptions}
            onChange={value => props.onUpdate('timeZoneId', value)}
          />
        </Form.Item>
      </div>
      <SystemConfigActions {...props} />
    </Form>
  );
}

function TimezoneFailure(props: SystemConfigEditorProps) {
  const { t } = useTranslation();
  if (!props.timezonesFailed) return null;
  return (
    <OperationalStatePanel
      kind="unavailable"
      title={t('systemConfig.timezonesUnavailable')}
      action={
        <Button size="small" disabled={props.locked} onClick={props.onTimezoneRetry}>
          {t('common.retry')}
        </Button>
      }
    />
  );
}

export function SystemConfigActions(props: SystemConfigActionsProps) {
  const { t } = useTranslation();
  if (!props.canConfigure || !props.dirty) return null;
  return (
    <OperationalFormActions>
      <Button disabled={props.locked} onClick={props.onDiscard}>
        {t('systemConfig.discard')}
      </Button>
      <Button type="primary" loading={props.saving} disabled={!props.valid || props.locked} onClick={props.onSave}>
        {t('common.save')}
      </Button>
    </OperationalFormActions>
  );
}
