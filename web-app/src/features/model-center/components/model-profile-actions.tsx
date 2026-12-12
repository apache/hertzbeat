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

import { Button, Space, Typography } from 'antd';
import type { TFunction } from 'i18next';
import { supportsProfileCapability } from '../model/model-center-view';
import type { ModelProfile } from '../model/model-contract';

export function ModelActions({
  row,
  edit,
  confirmTest,
  testing,
  t
}: {
  row: ModelProfile;
  edit: (profile: ModelProfile) => void;
  confirmTest: (profile: ModelProfile) => void;
  testing: string | undefined;
  t: TFunction;
}) {
  const supported = supportsProfileCapability({ type: row.providerType, protocol: row.protocol }, row.capability);
  return (
    <Space>
      <Button type="link" onClick={() => edit(row)}>
        {t('modelCenter.revise')}
      </Button>
      {supported ? (
        <Button
          type="link"
          loading={testing === row.revisionId}
          disabled={row.credentialRevoked || !!testing}
          onClick={() => confirmTest(row)}
        >
          {t('modelCenter.test')}
        </Button>
      ) : (
        <Typography.Text type="secondary">{t('modelCenter.testUnavailable')}</Typography.Text>
      )}
    </Space>
  );
}
