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

import { AnnotationProvider, useAnnotationStates } from '@perses-dev/dashboards';
import { useContext, type PropsWithChildren } from 'react';
import { useTranslation } from 'react-i18next';
import { DashboardAnnotationsContext } from './dashboard-annotations-context';

export function DashboardAnnotations({ children }: PropsWithChildren) {
  const specs = useContext(DashboardAnnotationsContext);
  return specs.length ? (
    <AnnotationProvider key={JSON.stringify(specs)} initialAnnotationSpecs={specs}>
      <AnnotationStatus />
      {children}
    </AnnotationProvider>
  ) : (
    children
  );
}
function AnnotationStatus() {
  const states = Object.values(useAnnotationStates());
  const { t } = useTranslation();
  if (states.some(s => s.error)) return <small role="alert">{t('signalDashboard.annotationError')}</small>;
  if (states.some(s => s.data?.some(e => e.tags?.coverage === 'first-200')))
    return <small role="status">{t('signalDashboard.annotationLimit')}</small>;
  return null;
}
