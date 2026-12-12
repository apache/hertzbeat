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
import { Alert } from 'antd';
import { useTranslation } from 'react-i18next';

/** Shared by both recording entry points; these limits also apply before leaving the initial site. */
export function RecordingCapabilityNotice({ profile }: { profile?: string | undefined } = {}) {
  const { t } = useTranslation();
  return (
    <Alert
      banner
      type="warning"
      showIcon
      message={t(
        profile === 'authorized-site-v1'
          ? 'inspection.replayProfile.authorized'
          : 'inspection.recorder.capability.title'
      )}
      description={t(
        profile === 'authorized-site-v1'
          ? 'inspection.recorder.capability.authorizedSummary'
          : 'inspection.recorder.capability.description'
      )}
    />
  );
}
