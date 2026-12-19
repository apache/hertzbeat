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

import { Input, Typography } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { ServiceIdentity } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-configure.module.css';

export function InstrumentationServiceIdentityFields(props: {
  service: ServiceIdentity;
  onService: (patch: Partial<ServiceIdentity>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <ServiceIdentityField
        required
        label={t('instrumentation.field.serviceName')}
        value={props.service.name}
        onChange={name => props.onService({ name })}
      />
      <ServiceIdentityField
        required
        label={t('instrumentation.field.serviceEnvironment')}
        value={props.service.environment}
        onChange={environment => props.onService({ environment })}
      />
      <details className={styles.advancedIdentity}>
        <summary>{t('instrumentation.action.reviewContext')}</summary>
        <div className={styles.advancedIdentityFields}>
          <ServiceIdentityField
            required
            label={t('instrumentation.field.serviceNamespace')}
            value={props.service.namespace}
            onChange={namespace => props.onService({ namespace })}
          />
          <ServiceIdentityField
            label={t('instrumentation.field.serviceInstanceId')}
            value={props.service.serviceInstanceId ?? ''}
            onChange={serviceInstanceId => props.onService({ serviceInstanceId })}
          />
          <ServiceIdentityField
            label={t('instrumentation.field.endpoint')}
            value={props.service.endpoint ?? ''}
            onChange={endpoint => props.onService({ endpoint })}
          />
        </div>
      </details>
    </>
  );
}

function ServiceIdentityField(props: {
  label: string;
  value: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [touched, setTouched] = useState(false);
  const errorId = useId();
  const invalid = Boolean(touched && props.required && !props.value.trim());
  return (
    <label className={styles.serviceNameField}>
      <Typography.Text strong>
        {props.label}
        {props.required && (
          <Typography.Text type="danger" aria-hidden>
            {' '}
            *
          </Typography.Text>
        )}
      </Typography.Text>
      <Input
        aria-label={props.label}
        required={props.required}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        status={invalid ? 'error' : ''}
        onBlur={() => setTouched(true)}
        value={props.value}
        onChange={event => props.onChange(event.target.value)}
      />
      {invalid && (
        <Typography.Text role="alert" id={errorId} type="danger">
          {t('common.requiredField')}
        </Typography.Text>
      )}
    </label>
  );
}
