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

import { Form, Radio, Select, Typography } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalFormDetails } from '@/shared/operational-page';
import formLayout from '@/shared/operational-page/operational-form.module.css';
import {
  hasExample,
  activeSetupFields,
  setupValue,
  validSetupField,
  type SetupField
} from '../model/instrumentation-setup';
import { launchMode, launchModes, selectLaunch, type LaunchMode } from '../model/instrumentation-launch';
import styles from './instrumentation-configure.module.css';
import type { FieldProps } from './instrumentation-configure-step-props';
import { SetupInput } from './instrumentation-setup-input';

const advanced = new Set<SetupField>([
  'collectorIp',
  'managerPort',
  'timeoutSeconds',
  'intervalSeconds',
  'pathProfile'
]);

export function SetupFields(props: FieldProps) {
  const { t } = useTranslation();
  const fields = activeSetupFields(props.recipeId, props.parameters, props.environment);
  const extra = fields.filter(key => advanced.has(key));
  const examples = hasExample(props.recipeId, props.environment);
  return (
    <>
      {examples && <ExampleChoice {...props} />}
      {(!examples || !props.parameters?.example) && <Launcher {...props} />}
      {fields
        .filter(field => !advanced.has(field))
        .map(field =>
          field === 'entrypoint' && examples && props.parameters?.example ? null : (
            <SetupInput key={field} field={field} {...props} />
          )
        )}
      {extra.length > 0 && <AdvancedSetup {...props} extra={extra} label={t('instrumentation.setup.advanced')} />}
    </>
  );
}

function Launcher({ recipeId, environment, parameters, onParameters }: FieldProps) {
  const { t } = useTranslation();
  const id = useId();
  const modes = launchModes(recipeId, environment);
  const mode = launchMode(recipeId, parameters, environment);
  if (!mode) return null;
  const field = modes[0] === 'fresh' ? 'configuration' : modes.includes('sample') ? 'project' : 'process';
  const label = t(`instrumentation.launch.${field}`);
  const instrumented = modes.includes('sample') && (mode === 'script' || mode === 'systemd');
  return (
    <Form.Item
      label={modes.length > 1 ? label : undefined}
      htmlFor={id}
      className={formLayout.full ?? ''}
      extra={
        <span id={id + '-help'} data-launch-mode={mode}>
          {t(instrumented ? 'instrumentation.launch.instrumented' : `instrumentation.launch.help.${mode}`)}
        </span>
      }
    >
      {modes.length > 1 && (
        <Select<LaunchMode>
          id={id}
          aria-label={label}
          aria-describedby={id + '-help'}
          value={mode}
          onChange={next => onParameters(selectLaunch(parameters, next))}
          options={modes.map(value => ({ value, label: t(`instrumentation.launch.mode.${value}`) }))}
        />
      )}
    </Form.Item>
  );
}

function ExampleChoice(props: FieldProps) {
  const { t } = useTranslation();
  const example = Boolean(props.parameters?.example);
  const name = setupValue(props.recipeId, 'entrypoint', props.parameters);
  return (
    <div className={formLayout.full}>
      <Radio.Group
        value={example}
        aria-label={t('instrumentation.setup.application')}
        onChange={() => props.onParameters({ ...props.parameters, example: !example })}
      >
        <Radio value={false}>{t('instrumentation.setup.existing')}</Radio>
        <Radio value={true}>{t('instrumentation.setup.example')}</Radio>
      </Radio.Group>
      {example && (
        <div className={styles.help}>
          {t('instrumentation.setup.exampleFolder')} <code>{name}</code>
        </div>
      )}
    </div>
  );
}

function AdvancedSetup(props: FieldProps & { extra: SetupField[]; label: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const invalid = props.extra.some(key => !validSetupField(props.recipeId, key, props.parameters));
  const summary = props.extra.flatMap(key => {
    const value = setupValue(props.recipeId, key, props.parameters);
    return value ? [t(`instrumentation.setup.label.${key}`) + ' ' + value] : [];
  });
  return (
    <div className={formLayout.full}>
      <OperationalFormDetails label={props.label} open={open || invalid} onOpenChange={setOpen}>
        <div className={formLayout.fields}>
          {props.extra.map(field => (
            <SetupInput key={field} field={field} {...props} />
          ))}
        </div>
      </OperationalFormDetails>
      {!open && !invalid && (
        <Typography.Text type="secondary" className={styles.help!}>
          {summary.join(' · ')}
        </Typography.Text>
      )}
    </div>
  );
}
