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

import { rangePickerClassName, rangePickerPopup, usePickerEscape } from '@/shared/time/range-picker';
import { RightCircleOutlined } from '@ant-design/icons';
import { Checkbox, DatePicker, Radio, TimePicker } from 'antd';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';

import {
  changeAlertSilenceType,
  type AlertSilenceDraft,
  type AlertSilenceInvalidDraftField,
  type AlertSilenceType
} from '../model/alert-silence-model';
import styles from '../shared/alert-silence-editor.module.css';
import { AlertSilenceFieldRow } from './alert-silence-field-row';

const weekdayOrder = [7, 1, 2, 3, 4, 5, 6] as const;

interface ScheduleWindowProps {
  draft: AlertSilenceDraft;
  disabled: boolean;
  update: (patch: Partial<AlertSilenceDraft>) => void;
}

interface AlertSilenceScheduleFieldsProps extends ScheduleWindowProps {
  invalidFields: AlertSilenceInvalidDraftField[];
  replace: (draft: AlertSilenceDraft) => void;
}

/** Owns schedule presentation while type normalization remains in the model. */
export function AlertSilenceScheduleFields({
  draft,
  disabled,
  invalidFields,
  update,
  replace
}: AlertSilenceScheduleFieldsProps) {
  const { t } = useTranslation();
  const changeType = (type: AlertSilenceType) => replace(changeAlertSilenceType(draft, type));

  return (
    <>
      <AlertSilenceFieldRow label={t('alertSilences.type')}>
        <Radio.Group
          aria-label={t('alertSilences.type')}
          disabled={disabled}
          optionType="button"
          buttonStyle="solid"
          value={draft.type}
          options={[
            { value: 0, label: t('alertSilences.once') },
            { value: 1, label: t('alertSilences.recurring') }
          ]}
          onChange={event => changeType(event.target.value as AlertSilenceType)}
        />
      </AlertSilenceFieldRow>
      {draft.type === 0 ? (
        <AlertSilenceOnceWindow
          draft={draft}
          disabled={disabled}
          invalid={invalidFields.includes('period')}
          update={update}
        />
      ) : (
        <AlertSilenceRecurringWindow
          draft={draft}
          disabled={disabled}
          invalidDays={invalidFields.includes('days')}
          invalidPeriod={invalidFields.includes('period')}
          update={update}
        />
      )}
    </>
  );
}

function AlertSilenceOnceWindow({ draft, disabled, invalid, update }: ScheduleWindowProps & { invalid: boolean }) {
  const escape = usePickerEscape();
  const { t } = useTranslation();

  return (
    <AlertSilenceFieldRow
      error={t('alertSilences.periodInvalid')}
      invalid={invalid}
      label={t('alertSilences.timeWindow')}
      wideControl
    >
      <DatePicker.RangePicker
        {...rangePickerPopup}
        {...escape}
        className={rangePickerClassName()}
        aria-label={t('alertSilences.timeWindow')}
        aria-invalid={invalid}
        disabled={disabled}
        showTime={{ format: 'HH:mm' }}
        format="YYYY-MM-DD HH:mm"
        {...(invalid ? { status: 'error' as const } : {})}
        value={[dayjs(draft.periodStart), dayjs(draft.periodEnd)]}
        onChange={range => {
          if (!range?.[0] || !range[1]) return;
          update({
            periodStart: range[0].format('YYYY-MM-DDTHH:mm'),
            periodEnd: range[1].format('YYYY-MM-DDTHH:mm')
          });
        }}
      />
    </AlertSilenceFieldRow>
  );
}

function AlertSilenceRecurringWindow({
  draft,
  disabled,
  invalidDays,
  invalidPeriod,
  update
}: ScheduleWindowProps & { invalidDays: boolean; invalidPeriod: boolean }) {
  const clockProps = clockOptions(disabled, invalidPeriod);
  const startEscape = usePickerEscape();
  const endEscape = usePickerEscape();
  const { t } = useTranslation();

  return (
    <>
      <AlertSilenceFieldRow
        error={t('alertSilences.daysRequired')}
        invalid={invalidDays}
        label={t('alertSilences.days')}
      >
        <div className={styles.weekdays} role="group" aria-label={t('alertSilences.days')} aria-invalid={invalidDays}>
          <Checkbox.Group
            disabled={disabled}
            value={draft.days}
            options={weekdayOrder.map(day => ({ value: day, label: t(`alertSilences.week.${day}`) }))}
            onChange={days => update({ days })}
          />
        </div>
      </AlertSilenceFieldRow>
      <AlertSilenceFieldRow
        error={t(
          draft.periodStart === draft.periodEnd ? 'alertSilences.recurringPeriodInvalid' : 'alertSilences.periodInvalid'
        )}
        invalid={invalidPeriod}
        label={t('alertSilences.timeWindow')}
        wideControl
      >
        <div className={styles.recurringTime} role="group" aria-label={t('alertSilences.timeWindow')}>
          <TimePicker
            {...startEscape}
            aria-label={t('alertSilences.start')}
            {...clockProps}
            value={timePickerValue(draft.periodStart)}
            onChange={value => value && update({ periodStart: value.format('HH:mm') })}
          />
          <RightCircleOutlined aria-hidden="true" />
          <TimePicker
            {...endEscape}
            aria-label={t('alertSilences.end')}
            {...clockProps}
            value={timePickerValue(draft.periodEnd)}
            onChange={value => value && update({ periodEnd: value.format('HH:mm') })}
          />
        </div>
      </AlertSilenceFieldRow>
    </>
  );
}

function clockOptions(disabled: boolean, invalidPeriod: boolean) {
  return {
    'aria-invalid': invalidPeriod,
    disabled,
    format: 'HH:mm',
    minuteStep: 5 as const,
    ...(invalidPeriod ? { status: 'error' as const } : {})
  };
}
function timePickerValue(value: string) {
  const [hours = 0, minutes = 0] = value.split(':').map(Number);
  return dayjs().hour(hours).minute(minutes).second(0).millisecond(0);
}
