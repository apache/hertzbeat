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

package org.apache.hertzbeat.manager.service.metrics;

import java.util.Collection;
import java.util.Comparator;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.observability.metrics.inventory.MetricTagPolicy;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

/** Compare-and-set updates across the explicitly selected workspace metrics. */
@Service
@RequiredArgsConstructor
public class MetricTagPolicyStore implements MetricTagPolicy.Source {
    private final JdbcTemplate sql;
    private final ObjectMapper json;
    private final TransactionTemplate transaction;

    /** Current revision and policy that can be restored. */
    public record Entry(long revision, MetricTagPolicy policy, MetricTagPolicy previous) { }

    /** Replacement of one metric policy at an expected revision. */
    public record Change(String metric, long revision, MetricTagPolicy policy) { }

    public Entry read(String workspace, String metric) {
        return sql.query("SELECT revision,policy_json,previous_json FROM hzb_metric_tag_policy WHERE workspace_id=? AND metric_name=?",
                (rs, index) -> new Entry(rs.getLong(1), json.readValue(rs.getString(2), MetricTagPolicy.class),
                        json.readValue(rs.getString(3), MetricTagPolicy.class)), workspace, metric)
                .stream().findFirst().orElseGet(() -> new Entry(0, MetricTagPolicy.ALL, null));
    }

    @Override
    public MetricTagPolicy current(String workspace, String metric) {
        return read(workspace, metric).policy();
    }

    public void save(String workspace, Collection<Change> changes) {
        try {
            transaction.executeWithoutResult(status -> changes.stream().sorted(Comparator.comparing(Change::metric))
                    .forEach(change -> update(workspace, change)));
        } catch (DuplicateKeyException concurrentCreate) {
            throw conflict();
        }
    }

    private void update(String workspace, Change change) {
        String encoded = json.writeValueAsString(change.policy());
        if (change.revision() == 0) {
            sql.update("INSERT INTO hzb_metric_tag_policy (workspace_id,metric_name,revision,policy_json,previous_json) VALUES (?,?,1,?,?)",
                    workspace, change.metric(), encoded, json.writeValueAsString(MetricTagPolicy.ALL));
        } else if (sql.update("UPDATE hzb_metric_tag_policy SET previous_json=policy_json,policy_json=?,revision=revision+1"
                        + " WHERE workspace_id=? AND metric_name=? AND revision=?",
                encoded, workspace, change.metric(), change.revision()) != 1) {
            throw conflict();
        }
    }

    static ResponseStatusException conflict() {
        return new ResponseStatusException(HttpStatus.CONFLICT, "metric_tag_estimate_stale");
    }
}
