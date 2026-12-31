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

package org.apache.hertzbeat.manager.service.logs;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Function;
import lombok.RequiredArgsConstructor;
import org.apache.hertzbeat.alert.service.LogWindowReader.Issue;
import org.apache.hertzbeat.common.entity.log.LogEntry;
import org.apache.hertzbeat.common.observability.dto.log.HistoricalLogRow;
import org.apache.hertzbeat.common.support.exception.TelemetryStorageUnavailableException;
import org.apache.hertzbeat.observability.logs.service.LogQueryService;
import org.apache.hertzbeat.warehouse.repository.InvestigationQueryRepository;
import org.apache.hertzbeat.warehouse.store.history.tsdb.LogIssuePopulation;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/** Projects issue impact from accepted stored occurrences and resolves drilldowns using the actual log destination. */
@Service
@RequiredArgsConstructor
public class LogErrorIssueService {
    private static final int PAGE = 20;
    private static final int SAMPLE_PAGE = 5;
    private final LogQueryService logs;
    private final LogIssueCatalog catalog;
    private final LogIssueLifecycle lifecycle;
    private final ObjectProvider<InvestigationQueryRepository> investigations;

    /** Operator-selected issue ordering, scoped to the selected time interval. */
    public enum Order { USERS, SESSIONS, COUNT, FIRST, LAST }

    /** Distinct known identities and occurrences lacking an unambiguous identity. */
    public record Impact(long unique, long unidentified) { }

    /** Counts and times are for the selected population. */
    public record Summary(UUID id, String service, String type, String message, String frame, String explicitFingerprint,
                          long occurrences, Impact users, Impact sessions, String firstNs, String lastNs, String status, String owner) { }

    /** A failed or over-budget read carries no population totals. */
    public record Issues(String state, Integer errors, Integer ungrouped, Integer matchedIssues, List<Summary> items) { }

    /** A destination is clickable only when the selected-record reader returns the exact occurrence. */
    public record Sample(String uid, String nanos, String release, String message, String destination) { }

    /** A known issue can have zero contributing rows in a subsequent window. */
    public record Detail(String state, UUID id, Integer occurrences, List<Sample> items) { }

    private record Member(LogEntry row, LogIssueFingerprint fingerprint) {
        String uid() { return HistoricalLogRow.recordUid(row); }

        String release() { return LogIssueFingerprint.text(row.getResource(), "service.version"); }

        long nanos() { return Objects.requireNonNull(row.getTimeUnixNano()); }
    }

    private record Group(String key, Member representative, List<Member> members, Impact users, Impact sessions, LogIssueLifecycle.View view) {
        long first() { return members.isEmpty() ? 0 : members.getLast().nanos(); }

        long last() { return members.isEmpty() ? 0 : members.getFirst().nanos(); }

        Summary summarize(UUID id) {
            var f = representative.fingerprint();
            if (members.isEmpty()) {
                return new Summary(id, f.service(), null, null, null, f.explicitFingerprint(), 0, users, sessions,
                        null, null, view.status(), view.owner());
            }
            return new Summary(id, f.service(), LogIssueFingerprint.summary(f.type()), LogIssueFingerprint.summary(f.message()),
                    LogIssueFingerprint.summary(f.frame()), f.explicitFingerprint(),
                    members.size(), users, sessions, Long.toString(first()), Long.toString(last()), view.status(), view.owner());
        }
    }

    private static LogIssueCatalog.Observation observed(Group group) {
        return new LogIssueCatalog.Observation(group.members().isEmpty() ? group.representative().nanos() : group.first(),
                group.representative().nanos());
    }

    private record Population(int errors, int ungrouped, List<Group> groups) { }

    public Issues list(LogQueryService.FacetQuery query, String source, String release, String filter, Order order, int page, boolean excluded) {
        var evidence = logs.errorIssueRecords(query, release);
        if (evidence.overBudget()) return new Issues("over_budget", null, null, null, List.of());
        var population = group(evidence, query, source);
        var ranked = population.groups().stream()
                .filter(g -> excluded == LogIssueLifecycle.EXCLUDED.equals(g.view().status()))
                .filter(g -> excluded || !g.members().isEmpty()).filter(g -> matches(g, filter)).sorted(ordering(order)).toList();
        var visible = ranked.stream().skip((long) page * PAGE).limit(PAGE).toList();
        var ids = catalog.resolve(query.workspaceId(), source, visible.stream()
                .collect(java.util.stream.Collectors.toMap(Group::key, LogErrorIssueService::observed)));
        return new Issues("ready", population.errors(), population.ungrouped(), ranked.size(),
                visible.stream().map(g -> g.summarize(ids.get(g.key()).id())).toList());
    }

    /** One series per durable issue. An incomplete native scan cannot recover an incident. */
    public List<Issue> monitor(LogQueryService.FacetQuery query,
            String release, String filter, String state, String measure, long sinceNs, long threshold) {
        var data = logs.errorIssueRecords(query, release);
        if (data.overBudget()) throw new TelemetryStorageUnavailableException();
        var groups = group(data, query, "external").groups().stream()
                .filter(g -> !g.members().isEmpty() && matches(g, filter)).toList();
        var ids = catalog.resolve(query.workspaceId(), "external", groups.stream()
                .collect(java.util.stream.Collectors.toMap(Group::key, LogErrorIssueService::observed)));
        var result = new ArrayList<Issue>();
        for (var group : groups) {
            var identity = ids.get(group.key());
            var view = group.view();
            boolean active = LogIssueLifecycle.OPEN.equals(view.status()) || LogIssueLifecycle.REVIEWED.equals(view.status());
            boolean eligible = active;
            if ("new".equals(state)) {
                eligible = LogIssueLifecycle.OPEN.equals(view.status()) && (identity.firstSeen() != null && identity.firstSeen() >= sinceNs
                        || view.regression() != null && view.regression() >= sinceNs);
            }
            long value = switch (measure) {
                case "occurrences" -> group.members().size();
                case "users" -> group.users().unique();
                case "sessions" -> group.sessions().unique();
                default -> throw new IllegalArgumentException("Invalid issue measure");
            };
            result.add(new Issue(identity.id().toString(), view.status(), measure, value, eligible && value > threshold));
        }
        result.sort(Comparator.comparing(Issue::id));
        return List.copyOf(result);
    }

    public Detail detail(LogQueryService.FacetQuery query, String source, String release, UUID id, int page) {
        String key = catalog.fingerprint(query.workspaceId(), source, id);
        if (key == null) return new Detail("missing", id, null, List.of());
        var evidence = logs.errorIssueRecords(query, release);
        if (evidence.overBudget()) return new Detail("over_budget", id, null, List.of());
        var members = group(evidence, query, source).groups().stream().filter(g -> g.key().equals(key)).findFirst()
                .map(Group::members).orElse(List.of());
        var destinationReader = investigations.getIfAvailable();
        var samples = members.stream().skip((long) page * SAMPLE_PAGE).limit(SAMPLE_PAGE)
                .map(m -> sample(destinationReader, query.workspaceId(), m)).toList();
        return new Detail("ready", id, members.size(), samples);
    }

    private static Sample sample(InvestigationQueryRepository reader, String workspace, Member member) {
        String uid = member.uid();
        String nanos = Long.toString(member.nanos());
        String state = destination(reader, workspace, uid, member.nanos());
        return new Sample(uid, nanos, member.release(), LogIssueFingerprint.summary(member.fingerprint().message()), state);
    }

    private static String destination(InvestigationQueryRepository reader, String workspace, String uid, long nanos) {
        if (uid == null) {
            return "unresolved";
        }
        if (reader == null) {
            return "unavailable";
        }
        long ms = nanos / 1_000_000;
        var selected = reader.selectedLog(new InvestigationQueryRepository.LogQuery(workspace, uid, ms, ms + 1));
        if (selected.status() == InvestigationQueryRepository.Status.STORAGE_UNAVAILABLE) {
            return "unavailable";
        }
        if (selected.rows().size() != 1) {
            return "unresolved";
        }
        var row = selected.rows().getFirst();
        return uid.equals(row.logRecordUid()) && Long.toString(nanos).equals(row.timeUnixNano()) ? "ready" : "unresolved";
    }

    private Population group(LogIssuePopulation evidence, LogQueryService.FacetQuery query, String source) {
        Map<String, List<Member>> byKey = new HashMap<>();
        int ungrouped = 0;
        for (var row : evidence.records()) {
            var f = LogIssueFingerprint.identify(row);
            if (f == null) ungrouped++;
            else byKey.computeIfAbsent(f.key(), k -> new ArrayList<>()).add(new Member(row, f));
        }
        var states = lifecycle.views(query.workspaceId(), source, byKey.keySet(), query.start() * 1_000_000L, query.end() * 1_000_000L);
        var groups = new ArrayList<Group>();
        byKey.forEach((key, members) -> {
            members.sort(Comparator.comparingLong(Member::nanos).reversed()
                    .thenComparing(Member::uid, Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(Member::release, Comparator.nullsLast(Comparator.naturalOrder()))
                    .thenComparing(m -> m.fingerprint().message(), Comparator.nullsLast(Comparator.naturalOrder())));
            var view = states.getOrDefault(key, LogIssueLifecycle.View.NEW);
            var representative = members.getFirst();
            if (LogIssueLifecycle.RESOLVED.equals(view.status())) {
                long now = LogIssueLifecycle.nowNanos();
                members.stream().mapToLong(Member::nanos).filter(t -> t > view.changed() && t <= now).min()
                        .ifPresent(t -> lifecycle.revisit(query.workspaceId(), source, key, view, t));
            }
            if (!view.exclusions().isEmpty()) {
                members.removeIf(m -> view.exclusions().stream().anyMatch(period -> period.contains(m.nanos())));
                if (!members.isEmpty()) representative = members.getFirst();
            }
            groups.add(new Group(key, representative, members, impact(members, LogIssueFingerprint::user),
                    impact(members, LogIssueFingerprint::session), view));
        });
        return new Population(evidence.records().size(), ungrouped, groups);
    }

    private static Impact impact(List<Member> members, Function<LogEntry, String> identity) {
        var known = members.stream().map(m -> identity.apply(m.row())).filter(Objects::nonNull).toList();
        return new Impact(known.stream().distinct().count(), members.size() - known.size());
    }

    private static boolean matches(Group group, String filter) {
        if (filter == null || filter.isEmpty()) return true;
        String needle = filter.toLowerCase(Locale.ROOT);
        if (group.members().isEmpty()) {
            var identity = group.representative().fingerprint();
            return java.util.stream.Stream.of(identity.service(), identity.explicitFingerprint()).filter(Objects::nonNull)
                    .anyMatch(value -> value.toLowerCase(Locale.ROOT).contains(needle));
        }
        return group.members().stream().map(Member::fingerprint).anyMatch(f ->
                java.util.stream.Stream.of(f.service(), f.type(), f.message(), f.frame(), f.explicitFingerprint())
                        .filter(Objects::nonNull).anyMatch(s -> s.toLowerCase(Locale.ROOT).contains(needle)));
    }

    private static Comparator<Group> ordering(Order order) {
        Comparator<Group> rank = switch (order) {
            case USERS -> Comparator.comparingLong(g -> g.users().unique());
            case SESSIONS -> Comparator.comparingLong(g -> g.sessions().unique());
            case COUNT -> Comparator.comparingLong(g -> g.members().size());
            case FIRST -> Comparator.comparingLong(Group::first);
            case LAST -> Comparator.comparingLong(Group::last);
        };
        return rank.reversed().thenComparing(Comparator.comparingLong(Group::last).reversed()).thenComparing(Group::key);
    }
}
