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

import org.apache.hertzbeat.common.entity.alerter.AlertDefine;

import java.util.List;
import java.util.Map;

/**
 * datasource service
 */
public interface DataSourceService {

    /** Maximum size of an alert query in UTF-16 code units. */
    int MAX_QUERY_LENGTH = 8_192;

    /** Optional exact executor binding stored with a periodic metric rule. */
    static String metricProvider(AlertDefine rule) {
        return rule.getAnnotations() == null ? null : rule.getAnnotations().get("hertzbeat_metric_datasource");
    }

    /** Check the expression and any explicit provider without querying the warehouse. */
    void validateMetricExpression(String datasource, String expr, String provider);

    /** Evaluate using the named PromQL executor when supplied. */
    List<Map<String, Object>> calculate(String datasource, String expr, String provider);

    /** Preview using the named PromQL executor when supplied. */
    List<Map<String, Object>> calculatePreview(String datasource, String expr, String provider);

    /**
     * execute query expr calculate
     * @param datasource datasource
     * @param expr query expr
     * @return result
     */
    List<Map<String, Object>> calculate(String datasource, String expr);

    /**
     * Execute a preview calculation while preserving query execution failures.
     * @param datasource datasource
     * @param expr query expr
     * @return preview result
     */
    List<Map<String, Object>> calculatePreview(String datasource, String expr);

    /**
     * query result set from db
     * @param datasource sql or promql
     * @param expr query expr
     * @return result
     */
    List<Map<String, Object>> query(String datasource, String expr);

    /**
     * query result set from db under an alert-type-specific SQL scope
     * @param datasource sql or promql
     * @param expr query expr
     * @param alertType alert rule type
     * @return result
     */
    List<Map<String, Object>> query(String datasource, String expr, String alertType);

    /**
     * Execute an alert preview query without exposing executor failure details.
     * @param datasource sql or promql
     * @param expr query expr
     * @param alertType alert rule type
     * @return preview rows
     */
    List<Map<String, Object>> queryPreview(String datasource, String expr, String alertType);

    /**
     * Get available datasource executors status
     * @return map containing available executors by type (promql, sql)
     */
    Map<String, Object> getAvailableExecutors();
}
