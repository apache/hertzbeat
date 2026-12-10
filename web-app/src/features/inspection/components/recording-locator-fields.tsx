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
import { Input } from 'antd';
import { useTranslation } from 'react-i18next';
import type { SemanticLocator } from '../model/browser-actions';

export function RecordingLocatorFields({
  locator,
  disabled,
  destination = false,
  change
}: {
  locator: SemanticLocator;
  disabled: boolean;
  destination?: boolean;
  change: (locator: SemanticLocator) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {!destination && <small>{t(`inspection.locatorKind.${locator.kind}`)}</small>}
      {locator.frames?.map((frame, index) => (
        <label key={index}>
          {t(destination ? 'inspection.recorder.fields.destinationFrame' : 'inspection.recorder.fields.frame', {
            index: index + 1,
            kind: t(`inspection.locatorKind.${frame.kind}`)
          })}
          <Input
            value={frame.name}
            disabled={disabled}
            maxLength={200}
            onChange={event =>
              change({
                ...locator,
                frames: locator.frames!.map((value, row) =>
                  row === index ? { ...value, name: event.target.value } : value
                )
              })
            }
          />
        </label>
      ))}
    </>
  );
}
