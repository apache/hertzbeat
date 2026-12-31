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

package org.apache.hertzbeat.alert.service;

import java.io.Serial;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;
import org.apache.hertzbeat.alert.util.AlertUtil;

/** A scheduled native result retains the measured group before rule labels and threshold fields are merged. */
public final class MetricWindowGroup extends HashMap<String, Object> {

    @Serial
    private static final long serialVersionUID = 1L;

    private static final Pattern FINGERPRINT = Pattern.compile("mw/[0-9]+/[0-9a-f]{64}");

    private final String groupDigest;

    public MetricWindowGroup(Map<String, String> measuredLabels) {
        super(measuredLabels);
        groupDigest = AlertUtil.calculateFingerprint(measuredLabels);
    }

    public String fingerprint(long ruleId) {
        return "mw/" + ruleId + "/" + groupDigest;
    }

    /** Ordinary durable fingerprints contain a label separator and cannot use this format. */
    public static boolean belongsTo(String ruleId, String fingerprint) {
        return ruleId != null && fingerprint != null && fingerprint.startsWith("mw/" + ruleId + "/")
                && FINGERPRINT.matcher(fingerprint).matches();
    }
}
