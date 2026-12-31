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

package org.apache.hertzbeat.warehouse.repository;

import com.fasterxml.jackson.annotation.JsonUnwrapped;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.warehouse.db.GreptimeSqlQueryExecutor;
import org.apache.hertzbeat.warehouse.repository.GreptimeServiceObservationRepository.Scope;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Repository;

/** Frontend requests with native parent-span evidence for an exact backend service. */
@Repository
@ConditionalOnProperty(prefix = "warehouse.store.greptime", name = "enabled", havingValue = "true")
@RequiredArgsConstructor
public class GreptimeFrontendImpact {
    private final GreptimeSqlQueryExecutor executor;

    /** Whether backend, browser ancestry and matching activity were observed. */
    public enum Status { NO_BACKEND_DATA, NO_LINKED_BROWSER, NO_MATCHING_ACTIVITY, OBSERVED }

    /** Exact public activity labels used to narrow the correlated browser population. */
    public record Filters(String journey, String operation, String view) {
        public Filters {
            journey = FrontendImpactLabel.NAME.filter(journey);
            operation = FrontendImpactLabel.NAME.filter(operation);
            view = FrontendImpactLabel.ROUTE.filter(view);
        }
    }

    /** A native backend span and the browser HTTP span from its ancestry. */
    public record Sample(String traceId, String spanId, String browserSpanId, long seenAt) { }

    /** Distinct observed identities and the request counts supporting them. */
    public record IdentityCoverage(Long distinct, Long affected, long identifiedRequests, long affectedIdentifiedRequests) { }

    /** Distinct journey attempts with pooled and equally weighted per-journey conversion rates. */
    public record Conversion(long attempts, long successes, long failures, long unknownOutcomes, Double rate, Double averageJourneyRate, long measuredJourneys) { }

    /** Recorded page requests and a returnable sample when one exists. */
    public record Page(String path, long requests, long affectedRequests, Sample sample) { }

    /** Distinct instrumented activities and their application-reported outcomes. */
    public record Action(String name, long attempts, long affectedAttempts, long successes, long failures, long unknownOutcomes, Sample sample) { }

    /** Observed options for the cascading journey, operation and view selectors. */
    public record Facets(List<String> journeys, List<String> operations, List<String> views) { }

    /** Metrics for one service and one frontend selection in a single time interval. */
    public record Metrics(long start, long end, Status status, long backendRequests, long linkedBackendRequests, long browserRequests,
                          long affectedBrowserRequests, IdentityCoverage users, IdentityCoverage accounts, IdentityCoverage sessions,
                          long pageIdentifiedRequests, long actionLinkedRequests, long classifiedRequests, Double errorRate, long latencySamples,
                          Double frontendP95Ms, Conversion conversion) { }

    /** Current metrics, the adjacent historical interval, and current groups with native evidence. */
    public record Result(@JsonUnwrapped Metrics current, Metrics previous, long totalPages, long totalActions, Sample sample,
                         List<Page> pages, List<Action> actions, Facets facets) { }

    /** Reads the service without any optional frontend filters. */
    public Result read(Scope scope) {
        return read(scope, new Filters(null, null, null));
    }

    /** Reads both intervals under the same service and activity selection. */
    public Result read(Scope scope, Filters filters) {
        if (scope == null || scope.workspace() == null || scope.workspace().isBlank() || scope.exactName() == null || scope.exactName().isBlank()
                || scope.start() < 0 || scope.end() <= scope.start() || scope.end() - scope.start() > GreptimeServiceObservationRepository.MAX_WINDOW_MILLIS) {
            throw new IllegalArgumentException("Invalid frontend impact scope");
        }
        long prior = scope.start() - (scope.end() - scope.start());
        var rows = executor.executeStrict(FrontendImpactQuery.build(scope, Objects.requireNonNull(filters), prior));
        var current = rows.stream().filter(row -> "current".equals(row.get("period"))).toList();
        var summary = summary(current);
        var previous = rows.stream().filter(row -> "previous".equals(row.get("period"))).toList();
        var pages = groups(current, "page").stream().map(row -> new Page(label(row), count(row, "requests"), count(row, "affected"), sample(row))).toList();
        var actions = groups(current, "action").stream().map(row -> new Action(label(row), count(row, "attempts"), count(row, "affected_attempts"),
                count(row, "successes"), count(row, "failures"), count(row, "attempts") - count(row, "successes") - count(row, "failures"), sample(row))).toList();
        return new Result(metrics(scope.start(), scope.end(), summary), prior < 0 ? null : metrics(prior, scope.start(), summary(previous)),
                count(summary, "pages"), count(summary, "actions"), sample(summary), pages, actions,
                new Facets(labels(current, "journey_option"), labels(current, "operation_option"), labels(current, "view_option")));
    }

    private static Metrics metrics(long start, long end, Map<String, Object> row) {
        long requests = count(row, "requests");
        long failures = count(row, "journey_failures");
        long successes = count(row, "journey_successes");
        long attempts = count(row, "journey_attempts");
        long affected = count(row, "affected");
        long classified = count(row, "classified");
        long latencies = count(row, "latencies");
        Status status = Status.OBSERVED;
        if (row.isEmpty()) {
            status = Status.NO_BACKEND_DATA;
        } else if (count(row, "all_browsers") == 0) {
            status = Status.NO_LINKED_BROWSER;
        } else if (requests == 0) {
            status = Status.NO_MATCHING_ACTIVITY;
        }
        return new Metrics(start, end, status, count(row, "backend"), count(row, "linked"), requests, affected,
                identity(row, "users"), identity(row, "accounts"), identity(row, "sessions"), count(row, "paged"), count(row, "acted"),
                classified, ratio(affected, classified), latencies, percentile(row, latencies),
                new Conversion(attempts, successes, failures, attempts - successes - failures, ratio(successes, successes + failures),
                        decimal(row, "average_journey_rate"), count(row, "measured_journeys")));
    }

    private static IdentityCoverage identity(Map<String, Object> row, String key) {
        long known = count(row, "known_" + key);
        long affectedKnown = count(row, "affected_known_" + key);
        Long distinct = known == 0 ? null : count(row, key);
        Long affected = known == 0 || affectedKnown == 0 && count(row, "affected") > 0 ? null : count(row, "affected_" + key);
        return new IdentityCoverage(distinct, affected, known, affectedKnown);
    }

    private static Sample sample(Map<String, Object> row) {
        return row.get("sample_browser") == null ? null : new Sample((String) row.get("trace_id"), (String) row.get("server_id"),
                (String) row.get("sample_browser"), count(row, "seen_ns") / 1_000_000);
    }

    private static Map<String, Object> summary(List<Map<String, Object>> rows) {
        return rows.isEmpty() ? Map.of() : groups(rows, "all").getFirst();
    }

    private static List<Map<String, Object>> groups(List<Map<String, Object>> rows, String category) {
        return rows.stream().filter(row -> category.equals(row.get("category"))).toList();
    }

    private static List<String> labels(List<Map<String, Object>> rows, String category) {
        return groups(rows, category).stream().map(GreptimeFrontendImpact::label).toList();
    }

    private static String label(Map<String, Object> row) {
        return (String) row.get("label");
    }

    private static long count(Map<String, Object> row, String key) {
        return row.isEmpty() ? 0 : ((Number) row.get(key)).longValue();
    }

    private static Double decimal(Map<String, Object> row, String key) {
        return row.get(key) == null ? null : ((Number) row.get(key)).doubleValue();
    }

    private static Double percentile(Map<String, Object> row, long measurements) {
        if (measurements == 0) {
            return null;
        }
        // Linear p95 lies at zero-based position (n - 1) * 19 / 20 in the measured browser durations.
        long lower = count(row, "p95_lower_ns");
        long upper = count(row, "p95_upper_ns");
        double fraction = ((measurements - 1) % 20 * 19 % 20) / 20.0;
        return (lower + (upper - lower) * fraction) / 1_000_000.0;
    }

    private static Double ratio(long numerator, long denominator) {
        return denominator == 0 ? null : (double) numerator / denominator;
    }
}
