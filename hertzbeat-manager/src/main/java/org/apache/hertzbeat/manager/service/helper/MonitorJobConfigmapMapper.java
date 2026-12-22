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

package org.apache.hertzbeat.manager.service.helper;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Configmap;
import org.apache.hertzbeat.common.entity.job.Job;
import org.apache.hertzbeat.common.entity.job.RuntimeParamDefine;
import org.apache.hertzbeat.common.entity.manager.Param;

/**
 * Maps monitor params to the configmap of a collection job. Every param the template declares gets an
 * entry, because the collector leaves a placeholder unresolved when its param has none.
 */
public final class MonitorJobConfigmapMapper {

    private MonitorJobConfigmapMapper() {
    }

    public static void apply(List<Param> params, Job job) {
        List<Configmap> configmaps = new ArrayList<>();
        Set<String> fields = new HashSet<>();
        for (Param param : params) {
            configmaps.add(new Configmap(param.getField(), param.getParamValue(), param.getType()));
            fields.add(param.getField());
        }
        if (job.getParams() != null) {
            for (RuntimeParamDefine define : job.getParams()) {
                if (fields.add(define.getField())) {
                    configmaps.add(new Configmap(define.getField(), define.getDefaultValue(),
                            CommonConstants.PARAM_TYPE_STRING));
                }
            }
        }
        job.setConfigmap(configmaps);
    }
}
