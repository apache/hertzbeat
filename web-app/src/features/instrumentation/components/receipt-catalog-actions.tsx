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

import { Button, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { EntityRegistration } from '@/features/entity/catalog';
import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import type { ReceiptCatalogActionsView } from '../model/receipt-catalog-actions-model';

export function ReceiptCatalogActions({ view }: { view: ReceiptCatalogActionsView }) {
  const { t } = useTranslation();
  return (
    <Space wrap>
      {view.entityId ? (
        <Link to={buildObservedRecordPath(view.entityId, { ...view.scope, timeZone: view.timeZone })}>
          {t('services.entity')}
        </Link>
      ) : view.registration ? (
        <EntityRegistration registration={view.registration} />
      ) : (
        <Button href={view.observation}>{t(view.review ? 'catalogIntake.review' : 'catalogIntake.observation')}</Button>
      )}
      <Link to={view.directory}>{t('catalogIntake.browse')}</Link>
    </Space>
  );
}
