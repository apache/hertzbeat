/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { lazy } from 'react';
import { useTranslation } from 'react-i18next';
import type { LogAskContext } from '../model/log-ask';
import { AskTrigger } from './ask-trigger';

const LogAskDialog = lazy(async () => ({ default: (await import('./log-ask-dialog')).LogAskDialog }));

export function LogAsk({ context }: { context: LogAskContext }) {
  const { t } = useTranslation();
  return (
    <>
      <AskTrigger>{close => <LogAskDialog key={context.identity} context={context} close={close} />}</AskTrigger>
      {context.pendingWindow && (
        <small>
          {t('explore.logAsk.draftTime', { preset: t('explore.timeRanges.' + context.pendingWindow.preset) })}
        </small>
      )}
    </>
  );
}
