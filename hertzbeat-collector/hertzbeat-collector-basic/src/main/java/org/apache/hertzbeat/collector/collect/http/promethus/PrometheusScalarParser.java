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

package org.apache.hertzbeat.collector.collect.http.promethus;

import java.math.RoundingMode;
import java.util.List;
import lombok.NoArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.collector.dispatch.DispatchConstants;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.protocol.HttpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.JsonUtil;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

/**
 * Processing prometheus returns a response format of type "scalar",
 * e.g. {"status":"success","data":{"resultType":"scalar","result":[1730000000,"42"]}}
 */
@Slf4j
@NoArgsConstructor
public class PrometheusScalarParser extends AbstractPrometheusParse {

    private static final String DATA = "data";
    private static final String RESULT = "result";
    /**
     * reads only data.resultType: trailing-token checking is off so the read stops there instead of scanning
     * the rest of a possibly large vector or matrix response
     */
    private static final ObjectReader RESULT_TYPE_READER = JsonMapper.shared().reader()
            .without(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .at("/data/resultType");

    @Override
    public Boolean checkType(String responseStr) {
        if (responseStr == null) {
            return false;
        }
        try {
            JsonNode resultType = RESULT_TYPE_READER.readTree(responseStr);
            return DispatchConstants.PARSE_PROM_QL_SCALAR.equals(resultType.asString(null));
        } catch (JacksonException e) {
            return false;
        }
    }

    @Override
    public void parse(String resp, List<String> aliasFields, HttpProtocol http, CollectRep.MetricsData.Builder builder) {
        JsonNode data = getData(resp);
        JsonNode result = data == null ? null : data.get(RESULT);
        // a scalar sample is [<unix_time number>, "<value string>"]
        if (result == null || !result.isArray() || result.size() != 2
                || !result.get(0).isNumber() || !result.get(1).isString()) {
            log.warn("prometheus scalar response has an unexpected result: {}", resp);
            return;
        }
        String timestamp = toMillis(result.get(0));
        String value = result.get(1).asString();
        CollectRep.ValueRow.Builder valueRowBuilder = CollectRep.ValueRow.newBuilder();
        for (String aliasField : aliasFields) {
            if (CommonConstants.PROM_TIME.equals(aliasField)) {
                valueRowBuilder.addColumn(timestamp);
            } else if (CommonConstants.PROM_VALUE.equals(aliasField)
                    || CommonConstants.PROM_METRIC_VALUE.equals(aliasField)) {
                valueRowBuilder.addColumn(value);
            } else {
                // scalar results carry no labels
                valueRowBuilder.addColumn(CommonConstants.NULL_VALUE);
            }
        }
        builder.addValueRow(valueRowBuilder.build());
    }

    private static JsonNode getData(String resp) {
        // quiet: a malformed body is already reported by the warn in parse
        JsonNode root = JsonUtil.fromJsonQuietly(resp);
        if (root == null || !root.isObject()) {
            return null;
        }
        JsonNode data = root.get(DATA);
        return data != null && data.isObject() ? data : null;
    }

    /**
     * Convert a prometheus timestamp in seconds (possibly fractional) to milliseconds as a plain string
     */
    private static String toMillis(JsonNode timeNode) {
        return timeNode.decimalValue().movePointRight(3).setScale(0, RoundingMode.DOWN).toPlainString();
    }
}
