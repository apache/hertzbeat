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

import java.util.List;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.common.entity.dto.PromVectorOrMatrix;
import org.apache.hertzbeat.common.entity.job.protocol.HttpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.apache.hertzbeat.common.util.JsonUtil;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.ObjectReader;
import tools.jackson.databind.json.JsonMapper;

/**
 * prometheus parse abstract class
 * todo: parse response formats for string type
 */
@Slf4j
public abstract class AbstractPrometheusParse {

    /**
     * reads only data.resultType: trailing-token checking is off so the read stops there instead of scanning
     * the rest of a possibly large vector or matrix response
     */
    private static final ObjectReader RESULT_TYPE_READER = JsonMapper.shared().reader()
            .without(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .at("/data/resultType");

    /**
     * Downstream node
     */
    private AbstractPrometheusParse prometheusParse;

    AbstractPrometheusParse() {
    }

    public AbstractPrometheusParse setInstance(AbstractPrometheusParse prometheusParse) {
        this.prometheusParse = prometheusParse;
        return this;
    }

    /**
     * checks the Prometheus response type: string, matrix, vector, scalar
     * todo：implementation for string type is missing
     * @param resultType data.resultType of the response, null when it is missing or unreadable
     * @return boolean indicating the result
     */
    abstract Boolean checkType(String resultType);

    /**
     * Parse the prom interface response data
     * @param resp The returned data
     * @param aliasFields alias fields
     * @param http httpProtocol
     * @param builder builder
     */
    abstract void parse(String resp, List<String> aliasFields, HttpProtocol http,
                        CollectRep.MetricsData.Builder builder);

    /**
     * Processing prom interface response data. The result type is read once for the whole chain, so only the
     * matching parser deserializes the full response
     * @param resp resp
     * @param aliasFields alias fields
     * @param http http
     * @param builder builder
     */
    public void handle(String resp, List<String> aliasFields, HttpProtocol http,
                       CollectRep.MetricsData.Builder builder) {
        String resultType = readResultType(resp);
        AbstractPrometheusParse parser = this;
        while (!parser.checkType(resultType)) {
            parser = parser.prometheusParse;
        }
        parser.parse(resp, aliasFields, http, builder);
    }

    /**
     * Deserialize a vector or matrix response and check its result type again
     * @param resp The returned data
     * @return the results, or an empty list when the response is unreadable, has no result, or its final
     *         result type does not match this parser
     */
    final List<PromVectorOrMatrix.Result> readVectorOrMatrixResults(String resp) {
        PromVectorOrMatrix response = JsonUtil.fromJson(resp, PromVectorOrMatrix.class);
        PromVectorOrMatrix.Data data = response == null ? null : response.getData();
        if (data == null) {
            return List.of();
        }
        // A duplicate resultType can override the first value used to select this parser.
        if (!checkType(data.getResultType())) {
            log.warn("prometheus response has conflicting result types: {} and {}, ignore its result",
                    readResultType(resp), data.getResultType());
            return List.of();
        }
        return data.getResult() == null ? List.of() : data.getResult();
    }

    /**
     * Read data.resultType without deserializing the result
     * @param resp The returned data
     * @return the result type, or null when it is missing or unreadable
     */
    static String readResultType(String resp) {
        if (resp == null) {
            return null;
        }
        try {
            return RESULT_TYPE_READER.readTree(resp).asString(null);
        } catch (JacksonException e) {
            return null;
        }
    }

}
