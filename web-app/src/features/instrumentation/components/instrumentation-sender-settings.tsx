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

import { Form, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import formLayout from '@/shared/operational-page/operational-form.module.css';
import { activeSetupFields, setupFields, validSetupField } from '../model/instrumentation-setup';
import { launchModes } from '../model/instrumentation-launch';
import { sourceInstruction } from '../model/instrumentation-instructions';
import { SetupFields } from './instrumentation-setup-fields';
import { InstrumentationPlatformField } from './instrumentation-configuration-fields';
import styles from './instrumentation-configure.module.css';
import type { ConfigureStepProps } from './instrumentation-configure-step-props';
export function SenderSettings(props: ConfigureStepProps) {
  const { t } = useTranslation();
  const keys = setupFields(props.recipeId);
  const heading = keys.includes('identity') ? 'collector' : keys.includes('entrypoint') ? 'application' : 'sender';
  return (
    <div className={styles.group}>
      <Typography.Title level={2}>{t(`instrumentation.setup.${heading}`)}</Typography.Title>
      <Form layout="vertical" component="div" className={formLayout.form}>
        <InstrumentationPlatformField
          platform={props.platform}
          options={props.platformOptions}
          onPlatform={props.onPlatform}
        />
        <div className={formLayout.fields}>
          <SetupFields {...props} />
        </div>
        {!keys.length && !launchModes(props.recipeId, props.environment).length && props.recipeId && (
          <Typography.Text type="secondary">
            {t(`instrumentation.instructions.prepare.${sourceInstruction(props.recipeId)}`)}
          </Typography.Text>
        )}
      </Form>
    </div>
  );
}

export function RequiredInputs(props: ConfigureStepProps) {
  const { t } = useTranslation();
  const fields = [
    !props.service.name.trim() && t('instrumentation.field.serviceName'),
    props.platformOptions.length > 1 && !props.platform && t('instrumentation.field.platform'),
    ...activeSetupFields(props.recipeId, props.parameters, props.environment)
      .filter(key => !validSetupField(props.recipeId, key, props.parameters))
      .map(key => t(`instrumentation.setup.label.${key}`))
  ].filter(Boolean);
  if (!fields.length) return null;
  return (
    <span className={styles.help} role="status" data-required-inputs>
      {t('instrumentation.setup.missing', { fields: fields.join(' · ') })}
    </span>
  );
}
