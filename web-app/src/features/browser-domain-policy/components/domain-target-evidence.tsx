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
import { Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import type { DomainPending } from '../model/domain-policy';
import styles from './domain-policy.module.css';

type Evidence = Pick<DomainPending, 'origin' | 'addresses' | 'port' | 'executorZone' | 'eligibility'> & {
  kind: string;
  resourceType?: string | null;
};
export function DomainTargetEvidence({ target }: { target: Evidence }) {
  const { t } = useTranslation();
  return (
    <div className={styles.evidence}>
      <Typography.Text code className={styles.origin ?? ''}>
        {target.origin}
      </Typography.Text>
      <Space size="small" wrap>
        <Typography.Text type="secondary">{t(`browserDomain.evidence.${target.kind}`)}</Typography.Text>
        {target.resourceType && <Typography.Text type="secondary">{target.resourceType}</Typography.Text>}
        <Typography.Text type="secondary">{t('browserDomain.evidence.port', { port: target.port })}</Typography.Text>
        <Typography.Text type="secondary">
          {t('browserDomain.evidence.zone', { zone: target.executorZone })}
        </Typography.Text>
        <Typography.Text type={target.eligibility === 'HARD_DENY' ? 'danger' : 'secondary'}>
          {t(`browserDomain.evidence.${target.eligibility}`)}
        </Typography.Text>
      </Space>
      <Typography.Text className={styles.addresses ?? ''}>
        {target.addresses.join(', ') || t('browserDomain.evidence.noAddresses')}
      </Typography.Text>
    </div>
  );
}
