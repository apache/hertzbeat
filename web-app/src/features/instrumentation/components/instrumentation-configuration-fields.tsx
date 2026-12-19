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

import { Form, Input, Radio, Typography } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';

import { selectedTransport } from '../model/instrumentation-setup';
import type { ConfigureStepProps } from './instrumentation-configure-step-props';
import { guideTransports, validIntakeToken } from '../model/intake-profile';

export function InstrumentationPlatformField(props: {
  platform?: string | undefined;
  options: string[];
  onPlatform: (platform: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (props.options.length < 2) return null;
  const name = (value: string) => t(`instrumentation.platform.${value}`, { defaultValue: value });
  return (
    <Form.Item
      label={t('instrumentation.field.platform')}
      required
      extra={
        <span id={id + '-hint'} data-sender-architecture>
          {t('instrumentation.field.senderArchitecture')}
        </span>
      }
    >
      <div
        role="radiogroup"
        aria-label={t('instrumentation.field.platform')}
        aria-required="true"
        aria-describedby={id + '-hint'}
      >
        <Radio.Group value={props.platform ?? null}>
          {props.options.map(value => (
            <Radio key={value} value={value} onChange={() => props.onPlatform(value)}>
              {name(value)}
            </Radio>
          ))}
        </Radio.Group>
      </div>
    </Form.Item>
  );
}

export function InstrumentationTokenField(props: {
  token: string;
  disabled?: boolean;
  onToken: (token: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const invalid = Boolean(props.token && !validIntakeToken(props.token));
  return (
    <Form.Item
      layout="vertical"
      htmlFor={id}
      label={t('instrumentation.field.token')}
      validateStatus={invalid ? 'error' : ''}
      help={invalid && <span id={id + '-error'}>{t('instrumentation.validation.token')}</span>}
      extra={<span id={id + '-hint'}>{t('instrumentation.field.tokenMemory')}</span>}
    >
      <Input.Password
        id={id}
        aria-invalid={invalid}
        aria-describedby={invalid ? id + '-error' : id + '-hint'}
        autoComplete="off"
        disabled={Boolean(props.disabled)}
        placeholder={t('instrumentation.field.tokenPlaceholder')}
        value={props.token}
        onChange={event => props.onToken(event.target.value)}
      />
    </Form.Item>
  );
}

export function TransportChoice(
  props: Pick<ConfigureStepProps, 'profiles' | 'profileId' | 'transport' | 'onTransport' | 'recipeId'> & {
    locked: boolean;
  }
) {
  const { t } = useTranslation();
  const profile = props.profiles.profiles.find(item => item.id === props.profileId);
  const options = guideTransports(props.recipeId, profile);
  const selected = selectedTransport(props.recipeId, profile, props.transport);
  const compatibility =
    selected === 'grpc' && props.recipeId?.startsWith('php_') ? (
      <Typography.Text type="warning">{t('instrumentation.launch.phpGrpc')}</Typography.Text>
    ) : null;
  if (options.length < 2) return compatibility;
  return (
    <Form.Item label={t('instrumentation.setup.transport')} layout="vertical" extra={compatibility}>
      <Radio.Group disabled={props.locked} value={selected} aria-label={t('instrumentation.setup.transport')}>
        {options.map(transport => (
          <Radio key={transport} value={transport} onChange={() => props.onTransport(transport)}>
            {t(`instrumentation.v2.transport.${transport}`)}
          </Radio>
        ))}
      </Radio.Group>
    </Form.Item>
  );
}
