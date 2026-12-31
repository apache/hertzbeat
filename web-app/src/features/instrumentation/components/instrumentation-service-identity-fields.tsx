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

import { Form, Input } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalFormDetails } from '@/shared/operational-page';
import formLayout from '@/shared/operational-page/operational-form.module.css';
import { serviceIdentityErrors } from '../model/instrumentation-guided-flow';
import type { ServiceIdentity } from '../model/instrumentation-v2-contract';

export function InstrumentationServiceIdentityFields(props: {
  service: ServiceIdentity;
  application?: boolean;
  recipeId?: string | undefined;
  showEndpoint: boolean;
  onService: (patch: Partial<ServiceIdentity>) => void;
}) {
  const { t } = useTranslation();
  const errors = serviceIdentityErrors(props.service, Boolean(props.application), props.recipeId);
  return (
    <Form layout="vertical" component="div" className={formLayout.form}>
      <div className={formLayout.fields}>
        <ServiceIdentityField
          label={t('instrumentation.field.serviceName')}
          required
          placeholder="checkout-api"
          hint={t('instrumentation.field.nameHint')}
          error={errors.name}
          value={props.service.name}
          onChange={name => props.onService({ name })}
        />
        <ServiceIdentityField
          label={t('instrumentation.field.serviceEnvironment')}
          placeholder="staging"
          hint={t('instrumentation.field.environmentHint')}
          error={errors.environment}
          value={props.service.environment}
          onChange={environment => props.onService({ environment })}
        />
      </div>
      <ServiceAttributes {...props} errors={errors} />
    </Form>
  );
}

function ServiceAttributes(
  props: Parameters<typeof InstrumentationServiceIdentityFields>[0] & {
    errors: ReturnType<typeof serviceIdentityErrors>;
  }
) {
  const { t } = useTranslation();
  const { errors } = props;
  const [open, setOpen] = useState(() =>
    Boolean(props.service.namespace || props.service.serviceInstanceId || props.service.endpoint)
  );
  const invalid = Boolean(errors.namespace || errors.serviceInstanceId || errors.endpoint);
  return (
    <OperationalFormDetails
      open={open || invalid}
      onOpenChange={setOpen}
      label={t('instrumentation.action.serviceAttributes')}
    >
      <div className={formLayout.fields}>
        <ServiceIdentityField
          label={t('instrumentation.field.serviceNamespace')}
          placeholder="shop"
          error={errors.namespace}
          value={props.service.namespace}
          onChange={namespace => props.onService({ namespace })}
        />
        <ServiceIdentityField
          label={t('instrumentation.field.serviceInstanceId')}
          placeholder="worker-1"
          error={errors.serviceInstanceId}
          hint={props.recipeId === 'hertzbeat_prometheus' ? t('instrumentation.field.prometheusInstance') : undefined}
          value={props.service.serviceInstanceId ?? ''}
          onChange={serviceInstanceId => props.onService({ serviceInstanceId })}
        />
        {props.showEndpoint && (
          <ServiceIdentityField
            label={t('instrumentation.field.endpoint')}
            placeholder="/orders/{id}"
            hint={t('instrumentation.field.routeHint')}
            error={errors.endpoint}
            value={props.service.endpoint ?? ''}
            onChange={endpoint => props.onService({ endpoint })}
            wide
          />
        )}
      </div>
    </OperationalFormDetails>
  );
}

function ServiceIdentityField(props: {
  label: string;
  error: 'resource' | 'managedSource' | 'instance' | 'endpoint' | undefined;
  hint?: string | undefined;
  placeholder?: string;
  value: string;
  required?: boolean;
  wide?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const { t } = useTranslation();
  return (
    <Form.Item
      label={props.label}
      htmlFor={id}
      required={Boolean(props.required)}
      validateStatus={props.error ? 'error' : ''}
      help={props.error ? <span id={id + '-error'}>{t(`instrumentation.validation.${props.error}`)}</span> : null}
      extra={props.hint ? <span id={id + '-hint'}>{props.hint}</span> : null}
      className={props.wide ? (formLayout.full ?? '') : ''}
    >
      <Input
        id={id}
        aria-label={props.label}
        aria-required={props.required}
        aria-invalid={Boolean(props.error)}
        aria-describedby={props.error ? id + '-error' : props.hint ? id + '-hint' : undefined}
        placeholder={props.placeholder}
        value={props.value}
        onChange={event => props.onChange(event.target.value)}
      />
    </Form.Item>
  );
}
