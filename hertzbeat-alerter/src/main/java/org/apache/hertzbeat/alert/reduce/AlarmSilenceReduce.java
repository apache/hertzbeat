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

package org.apache.hertzbeat.alert.reduce;

import java.time.Clock;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.Supplier;

import org.apache.hertzbeat.alert.dao.AlertSilenceDao;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.common.cache.CacheFactory;
import org.apache.hertzbeat.common.entity.alerter.AlertSilence;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Silence alert handler
 * Refer from prometheus alert silencing mechanism
 */
@Component
public class AlarmSilenceReduce {

    private final AlertSilenceDao alertSilenceDao;
    private final AlertNoticeDispatch dispatcherAlarm;
    private final Supplier<ZonedDateTime> nowSupplier;

    @Autowired
    public AlarmSilenceReduce(AlertSilenceDao alertSilenceDao, AlertNoticeDispatch dispatcherAlarm) {
        this(alertSilenceDao, dispatcherAlarm, () -> ZonedDateTime.now(ZoneId.systemDefault()));
    }

    AlarmSilenceReduce(AlertSilenceDao alertSilenceDao, AlertNoticeDispatch dispatcherAlarm, Clock clock) {
        this(alertSilenceDao, dispatcherAlarm, () -> ZonedDateTime.now(clock));
    }

    private AlarmSilenceReduce(AlertSilenceDao alertSilenceDao, AlertNoticeDispatch dispatcherAlarm,
                               Supplier<ZonedDateTime> nowSupplier) {
        this.alertSilenceDao = alertSilenceDao;
        this.dispatcherAlarm = dispatcherAlarm;
        this.nowSupplier = nowSupplier;
    }

    /**
     * Process alert with silence rules
     * If alert matches any active silence rule, it will be silenced
     *
     * @param groupAlert The alert to be processed
     */
    public boolean silenceAlarm(GroupAlert groupAlert) {
        List<AlertSilence> alertSilenceList = CacheFactory.getAlertSilenceCache();
        if (alertSilenceList == null) {
            alertSilenceList = alertSilenceDao.findAlertSilencesByEnableTrue();
            CacheFactory.setAlertSilenceCache(alertSilenceList);
        }

        // Check each silence rule
        for (AlertSilence alertSilence : alertSilenceList) {
            // Check if alert matches silence rule
            boolean match = alertSilence.isMatchAll();
            if (!match && groupAlert.getGroupLabels() != null) {
                Map<String, String> labels = alertSilence.getLabels();
                Map<String, String> alertLabels = groupAlert.getGroupLabels();
                // every configured label must match, as the silence form describes
                match = labels != null && !labels.isEmpty() && labels.entrySet().stream().allMatch(item ->
                    alertLabels.containsKey(item.getKey()) && Objects.equals(item.getValue(), alertLabels.get(item.getKey())));
            }

            if (match) {
                ZonedDateTime now = nowSupplier.get();
                if (alertSilence.getType() == 0 || alertSilence.getType() == 1) {
                    if (checkAndSave(now, alertSilence)) {
                        continue;
                    }
                    // Alert is silenced
                    return true;
                }
            }
        }

        // No matching silence rule, forward the alert
        return dispatcherAlarm.dispatchAlarm(groupAlert);
    }

    /**
     * Check if alert time is within silence period and update silence rule counter
     *
     * @param now          Current time
     * @param alertSilence Silence rule to check
     * @return true if alert should not be silenced, false if alert should be silenced
     */
    private boolean checkAndSave(ZonedDateTime now, AlertSilence alertSilence) {
        boolean matched;
        if (alertSilence.getType() == 1) {
            matched = matchesCyclicWindow(now, alertSilence);
        } else {
            ZoneId zoneId = now.getZone();
            LocalDateTime nowDateTime = now.toLocalDateTime();
            boolean startMatch = alertSilence.getPeriodStart() == null
                || nowDateTime.isAfter(alertSilence.getPeriodStart().withZoneSameInstant(zoneId).toLocalDateTime());
            boolean endMatch = alertSilence.getPeriodEnd() == null
                || nowDateTime.isBefore(alertSilence.getPeriodEnd().withZoneSameInstant(zoneId).toLocalDateTime());
            matched = startMatch && endMatch;
        }

        if (matched) {
            if (alertSilence.getId() != null) {
                alertSilenceDao.incrementTimesById(alertSilence.getId());
            }
            return false;
        }
        return true;
    }

    private boolean matchesCyclicWindow(ZonedDateTime now, AlertSilence alertSilence) {
        List<Byte> days = alertSilence.getDays();
        if (days == null || days.isEmpty()) {
            return false;
        }
        ZoneId zoneId = now.getZone();
        LocalTime nowTime = now.toLocalTime();
        // compare wall-clock times in the server time zone, the stored offset may differ from it
        LocalTime startTime = alertSilence.getPeriodStart() == null
            ? null : alertSilence.getPeriodStart().withZoneSameInstant(zoneId).toLocalTime();
        LocalTime endTime = alertSilence.getPeriodEnd() == null
            ? null : alertSilence.getPeriodEnd().withZoneSameInstant(zoneId).toLocalTime();
        byte currentDayOfWeek = (byte) now.getDayOfWeek().getValue();
        if (startTime != null && endTime != null && startTime.isAfter(endTime)) {
            // Cross-midnight window, e.g. 23:00-02:00:
            // pre-midnight [startTime, 24:00) belongs to currentDayOfWeek,
            // post-midnight [00:00, endTime] belongs to the previous day.
            if (!nowTime.isBefore(startTime)) {
                return days.contains(currentDayOfWeek);
            }
            if (!nowTime.isAfter(endTime)) {
                byte previousDayOfWeek = (byte) now.minusDays(1).getDayOfWeek().getValue();
                return days.contains(previousDayOfWeek);
            }
            return false;
        }
        if (!days.contains(currentDayOfWeek)) {
            return false;
        }
        if (startTime == null && endTime == null) {
            return true;
        }
        if (startTime == null) {
            return !nowTime.isAfter(endTime);
        }
        if (endTime == null) {
            return !nowTime.isBefore(startTime);
        }
        return !nowTime.isBefore(startTime) && !nowTime.isAfter(endTime);
    }
}
