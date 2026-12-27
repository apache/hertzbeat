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

import { Fragment } from 'react';
import { useTranslation } from 'react-i18next';
import { serviceCostCategories, type ServiceCostAllocation } from '../model/service-cost';
import type { ServiceRead } from '../model/services-model';
import styles from './service-cost-evidence.module.css';
import section from './observed-service.module.css';

export function ServiceCostPanel({
  configuration,
  allocation,
  open,
  setOpen
}: {
  configuration: ServiceRead<boolean>;
  allocation: ServiceRead<ServiceCostAllocation>;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  if (
    configuration.kind === 'idle' ||
    configuration.kind === 'loading' ||
    (configuration.kind === 'ready' && !configuration.data)
  )
    return null;
  return (
    <details className={section.evidenceSection} open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>{t('services.cost.title')}</summary>
      {open &&
        (configuration.kind === 'ready' ? (
          <ServiceCostEvidence state={allocation} />
        ) : (
          <p role="status">{t('services.cost.unavailable')}</p>
        ))}
    </details>
  );
}

function ServiceCostEvidence({ state }: { state: ServiceRead<ServiceCostAllocation> }) {
  const { t, i18n } = useTranslation();
  if (state.kind === 'loading' || state.kind === 'idle') return <p role="status">{t('services.state.loading')}</p>;
  if (state.kind !== 'ready') return <p role="status">{t('services.cost.unavailable')}</p>;
  const allocation = state.data;
  if (allocation.total === null) return <p role="status">{t('services.cost.empty')}</p>;
  const format = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: allocation.currency,
    currencyDisplay: 'code',
    maximumFractionDigits: 5
  });
  return (
    <>
      <p className={styles.source}>
        {t('services.cost.source')} · {t('services.cost.containers', { count: allocation.containerCount })}
      </p>
      <dl className={styles.breakdown}>
        <dt>
          <strong>{t('services.cost.total')}</strong>
        </dt>
        <dd>
          <strong>{format.format(allocation.total)}</strong>
        </dd>
        {serviceCostCategories.map(category => {
          const amount = allocation.breakdown[category];
          if (amount === undefined || amount === 0) return null;
          return (
            <Fragment key={category}>
              <dt>{t('services.cost.' + category)}</dt>
              <dd>{format.format(amount)}</dd>
            </Fragment>
          );
        })}
      </dl>
    </>
  );
}
