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
import { Button, Form, Input } from 'antd';
import { useTranslation } from 'react-i18next';

import formLayout from '@/shared/operational-page/operational-form.module.css';
import {
  derivePublicAccessEndpoints,
  validServerGrpcEndpoint,
  validServerHttpEndpoint,
  type PublicAccessConfigDraft
} from '../model/public-access-config-model';

export function ServerOtlpFields({
  current,
  onUpdate
}: {
  current: PublicAccessConfigDraft;
  onUpdate: (field: keyof PublicAccessConfigDraft, value: string) => void;
}) {
  const { t } = useTranslation();
  const suggestion = derivePublicAccessEndpoints(current.publicBaseUrl)?.http;
  const grpcValid = validServerGrpcEndpoint(current.serverOtlpGrpcEndpoint);
  const httpValid = validServerHttpEndpoint(current.serverOtlpHttpEndpoint);
  return (
    <div className={formLayout.fields}>
      <Form.Item
        name="serverOtlpHttpEndpoint"
        className={formLayout.full ?? ''}
        label={t('systemConfig.publicAccess.otlpHttp')}
        validateStatus={httpValid ? '' : 'error'}
        help={!httpValid && t('systemConfig.publicAccess.invalidHttp')}
        extra={
          <>
            {t('systemConfig.publicAccess.otlpHttpHelp')}
            {suggestion && !current.serverOtlpHttpEndpoint && (
              <Button size="small" type="link" onClick={() => onUpdate('serverOtlpHttpEndpoint', suggestion)}>
                {t('systemConfig.publicAccess.useHttp')}
              </Button>
            )}
          </>
        }
      >
        <Input placeholder={suggestion} />
      </Form.Item>
      <Form.Item
        name="serverOtlpGrpcEndpoint"
        className={formLayout.full ?? ''}
        label={t('systemConfig.publicAccess.otlpGrpc')}
        validateStatus={grpcValid ? '' : 'error'}
        help={!grpcValid && t('systemConfig.publicAccess.invalidGrpc')}
        extra={t('systemConfig.publicAccess.otlpGrpcHelp')}
      >
        <Input />
      </Form.Item>
    </div>
  );
}
