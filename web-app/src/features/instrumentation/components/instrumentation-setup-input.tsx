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

import { Button, Form, Input } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import formLayout from '@/shared/operational-page/operational-form.module.css';
import { sampleLogFile, suggestedLogPath } from '../model/collector-preflight';
import { setupValue, validSetupField, type SetupField } from '../model/instrumentation-setup';
import type { FieldProps } from './instrumentation-configure-step-props';

const hints: Partial<Record<SetupField, string>> = {
  identity: 'edge-01',
  managerHost: 'manager.example.org',
  collectorIp: '192.0.2.5',
  metricsUrl: 'http://127.0.0.1:9090/metrics',
  requestUrl: 'http://127.0.0.1/orders',
  unit: 'orders.service',
  script: 'bin/start.sh',
  serverHome: '/opt/tomcat',
  npmScript: 'start:prod',
  processName: 'orders',
  module: 'orders.wsgi:application',
  djangoSettingsModule: 'orders.settings',
  image: 'orders:1.0',
  composeService: 'orders',
  deployment: 'orders',
  kubeNamespace: 'default',
  container: 'web',
  vectorInput: 'app_logs',
  logTag: 'orders',
  cmakeTarget: 'inventory-api',
  logPath: '/var/log/orders/*.log'
};

function showFieldError(field: SetupField, recipeId: FieldProps['recipeId'], parameters: FieldProps['parameters']) {
  const touched = setupValue(recipeId, field, parameters) !== '' || parameters?.[field] !== undefined;
  return touched && !validSetupField(recipeId, field, parameters);
}

type InputProps = FieldProps & { field: SetupField };

function fieldHint(t: ReturnType<typeof useTranslation>['t'], { field, recipeId, environment }: InputProps) {
  if (field !== 'entrypoint') return t(`instrumentation.setup.hint.${field}`);
  if (environment === 'vm' && recipeId?.startsWith('java_')) return t('instrumentation.setup.hint.jar');
  if (recipeId === 'go_ebpf_preview') return t('instrumentation.setup.hint.executable');
  return t('instrumentation.setup.hint.entrypoint', { example: setupValue(recipeId, field) });
}

const wideFields = new Set<SetupField>([
  'entrypoint',
  'metricsUrl',
  'logPath',
  'requestUrl',
  'module',
  'djangoSettingsModule',
  'unit',
  'script',
  'image',
  'serverHome',
  'deployment',
  'vectorInput',
  'cmakeTarget',
  'npmScript',
  'composeService',
  'processName',
  'logTag'
]);

function fieldPlaceholder({ recipeId, field, parameters }: InputProps) {
  const target = recipeId === 'go_ebpf_preview';
  return target
    ? '/opt/shop/bin/checkout'
    : field === 'serverHome' && parameters?.launch === 'jboss'
      ? '/opt/wildfly'
      : field === 'module' && recipeId?.includes('flask')
        ? 'orders:app'
        : hints[field];
}

export function SetupInput(props: InputProps) {
  const { field, recipeId, parameters, onParameters } = props;
  const { t } = useTranslation();
  const id = useId();
  const value = setupValue(recipeId, field, parameters);
  const required = !['collectorIp', 'requestUrl'].includes(field);
  const error = showFieldError(field, recipeId, parameters);
  const wide = wideFields.has(field);
  const label = t(`instrumentation.setup.label.${field}`);
  const hint = fieldHint(t, props);
  const placeholder = fieldPlaceholder(props);
  const change = (text: string) => {
    const draft = { ...parameters, [field]: text };
    if (draft.trial?.field === field) delete draft.trial;
    onParameters(draft);
  };
  return (
    <Form.Item
      label={label}
      htmlFor={id}
      required={required}
      className={wide ? (formLayout.full ?? '') : ''}
      help={<span id={id + '-help'}>{error && !value ? t('instrumentation.setup.required') : hint}</span>}
      extra={trialControl(props, value, error, t)}
      validateStatus={error ? 'error' : ''}
    >
      <Input
        id={id}
        aria-label={label}
        aria-required={required}
        aria-describedby={id + '-help'}
        aria-invalid={error}
        value={value}
        placeholder={placeholder}
        autoComplete="off"
        inputMode={['intervalSeconds', 'timeoutSeconds', 'managerPort'].includes(field) ? 'numeric' : 'text'}
        onChange={event => change(event.target.value)}
      />
    </Form.Item>
  );
}

function trialControl(
  { field, parameters, service, onParameters }: InputProps,
  value: string,
  error: boolean,
  t: ReturnType<typeof useTranslation>['t']
) {
  if (parameters?.launch === 'merge') return field === 'logPath' ? t('instrumentation.setup.mergeLog') : undefined;
  if (field !== 'logPath' && field !== 'metricsUrl') return undefined;
  const select = (path: string) => onParameters({ ...parameters, trial: { field, value: path } });
  if (field === 'logPath') return <LogPathHint value={value} error={error} name={service.name} onUse={select} />;
  return (
    <Button type="link" size="small" onClick={() => select('http://127.0.0.1:19512/metrics')}>
      {t('instrumentation.setup.localTarget')}
    </Button>
  );
}

function LogPathHint({
  value,
  error,
  name,
  onUse
}: {
  value: string;
  error: boolean;
  name: string;
  onUse: (path: string) => void;
}) {
  const { t } = useTranslation();
  const suggested = suggestedLogPath(name);
  if (!value && suggested)
    return (
      <Button type="link" size="small" onClick={() => onUse(suggested)}>
        {t('instrumentation.setup.tryDirectory', { path: suggested })}
      </Button>
    );
  if (error || !value) return null;
  const sample = sampleLogFile(value);
  return sample ? (
    <span>
      {t('instrumentation.setup.patternLog')} <code>{sample}</code>
    </span>
  ) : (
    <span>{t('instrumentation.setup.actualLog')}</span>
  );
}
