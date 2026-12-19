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
import { copyBrowserText } from '@/shared/browser-clipboard';
import { Alert, App, Button, Input, Space } from 'antd';
import { useTranslation } from 'react-i18next';

export function IssuedToken(props: { token: string; onAcknowledged: () => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Alert type="warning" showIcon message={t('instrumentation.token.acknowledgementRequired')} />
      <Input.Password
        readOnly
        autoComplete="off"
        aria-label={t('token.mask')}
        value={props.token}
        onFocus={event => event.target.select()}
      />
      <Space wrap>
        <CopyIssuedToken token={props.token} />
        <Button onClick={props.onAcknowledged}>{t('instrumentation.token.acknowledge')}</Button>
      </Space>
    </>
  );
}

export function CopyIssuedToken(props: { token: string }) {
  const { t } = useTranslation();
  const { message } = App.useApp();
  async function copy() {
    try {
      await copyBrowserText(props.token);
      void message.success(t('token.copySuccess'));
    } catch {
      void message.warning(t('token.copyFailed'));
    }
  }
  return <Button onClick={() => void copy()}>{t('token.copy')}</Button>;
}
