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

import { Space, Tag, Typography } from 'antd';
import type { TFunction } from 'i18next';
import type { ModelProfile, ModelVerification, ModelVerificationRead } from '../model/model-contract';

export function ModelVerificationStatus({
  profile,
  read,
  locale,
  t
}: {
  profile: ModelProfile;
  read: ModelVerificationRead;
  locale: string;
  t: TFunction;
}) {
  const receipt = latestReceipt(read.data, profile.revisionId);
  if (profile.credentialRevoked) return <Tag>{t('modelCenter.revoked')}</Tag>;
  if (receipt) return <Receipt receipt={receipt} locale={locale} t={t} />;
  if (read.isError) return <Tag>{t('modelCenter.verificationsUnavailable')}</Tag>;
  if (read.isPending) return <Tag>{t('modelCenter.verificationsLoading')}</Tag>;
  return <Tag>{t('modelCenter.unverified')}</Tag>;
}

function Receipt({ receipt, locale, t }: { receipt: ModelVerification; locale: string; t: TFunction }) {
  const status = t(`aiWorkspace.providers.testResult.${receipt.status}`, { defaultValue: receipt.status });
  const checkedAt = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(
    receipt.checkedAt
  );
  return (
    <Space direction="vertical" size={2}>
      <Tag {...(receipt.status === 'OK' ? { color: 'green' } : {})}>{status}</Tag>
      <Typography.Text type="secondary">
        {t('modelCenter.verificationMetadata', { checkedAt, elapsedMs: receipt.elapsedMs })}
      </Typography.Text>
    </Space>
  );
}

function latestReceipt(receipts: ModelVerificationRead['data'], revisionId: string) {
  return receipts
    ?.filter(receipt => receipt.revisionId === revisionId)
    .reduce<ModelVerification | undefined>(
      (latest, receipt) => (!latest || receipt.checkedAt > latest.checkedAt ? receipt : latest),
      undefined
    );
}
