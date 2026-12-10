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

package org.apache.hertzbeat.manager.inspection.domain;

import static org.apache.hertzbeat.manager.inspection.domain.BrowserDomainPolicy.failure;

import com.fasterxml.jackson.core.JsonFactory;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.collector.runtime.browser.BrowserTargetPolicy;
import org.apache.hertzbeat.manager.inspection.InspectionRecordingStore.Owner;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

/** Exact owner/Flow/network partitions keep future policy separate from observed dependencies. */
public final class BrowserTargetPolicyStore {
    public static final int RULE_LIMIT = 128;
    public static final int OBSERVATION_LIMIT = 128;
    private static final ObjectMapper JSON = new ObjectMapper(JsonFactory.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION).build());
    private final JdbcTemplate sql;

    public BrowserTargetPolicyStore(JdbcTemplate sql) { this.sql = java.util.Objects.requireNonNull(sql); }

    /** Only partitions already created from trusted executor observations can supply a review realm. */
    public List<Subject> subjects(Owner owner, String flow, String zone) {
        try {
            var values = sql.query("select realm_fingerprint from hzb_browser_target_policy where workspace_id=? and owner_principal=?"
                    + " and root_flow_id=? and collector_zone=? order by last_observed_at desc,updated_at desc limit 129", (row, index) ->
                    new Subject(owner, flow, zone, row.getString("realm_fingerprint")), owner.workspace(), owner.principal(), flow, zone);
            if (values.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
            return List.copyOf(values);
        } catch (DataAccessException unavailable) { throw failure("BROWSER_TARGET_POLICY_UNAVAILABLE"); }
    }

    /** Metadata alone can never select a future execution realm. */
    public Subject reviewedSubject(Owner owner, String flow, String zone) {
        try {
            return sql.query("select realm_fingerprint from hzb_browser_target_policy where workspace_id=? and owner_principal=?"
                    + " and root_flow_id=? and collector_zone=? and reviewed_at is not null order by reviewed_at desc limit 1", (row, index) ->
                    new Subject(owner, flow, zone, row.getString(1)), owner.workspace(), owner.principal(), flow, zone).stream().findFirst().orElse(null);
        } catch (DataAccessException unavailable) { throw failure("BROWSER_TARGET_POLICY_UNAVAILABLE"); }
    }

    /** The target identifier is part of every rule within this atomically reviewed Flow partition. */
    public record Subject(Owner owner, String rootFlowId, String collectorZone, String realmFingerprint) {
        public Subject {
            if (owner == null) throw failure("BROWSER_TARGET_BINDING_INVALID");
            text(rootFlowId, 200);
            text(collectorZone, 200);
            if (realmFingerprint == null || !realmFingerprint.matches("[a-f0-9]{64}")) throw failure("BROWSER_TARGET_BINDING_INVALID");
        }

        @Override public String toString() { return "BrowserTargetSubject[redacted]"; }
    }

    /** A future preference is revalidated into a fresh bounded native grant on each execution. */
    public record Rule(String targetId, String origin, String kind, BrowserDomainPolicy.Decision decision,
                       List<String> addresses, boolean privateNetwork, long expiresAt) {
        public Rule {
            text(targetId, 200);
            origin = BrowserTargetPolicy.canonicalOrigin(origin);
            if (kind == null || !Set.of("DOCUMENT", "PRIVATE_RESOURCE").contains(kind) || decision == null || expiresAt < 0) {
                throw failure("BROWSER_TARGET_POLICY_INVALID");
            }
            addresses = BrowserTargetPolicy.addresses(addresses);
            if (decision == BrowserDomainPolicy.Decision.ALLOW && addresses.isEmpty()
                    || decision == BrowserDomainPolicy.Decision.ALLOW && "PRIVATE_RESOURCE".equals(kind) && !privateNetwork) {
                throw failure("BROWSER_TARGET_POLICY_INVALID");
            }
        }

        public String key() { return targetId + "\n" + kind + "\n" + origin; }

        @Override public String toString() { return "BrowserTargetRule[redacted]"; }
    }

    /** Metadata is tied to its server-owned target, and never carries a decision. */
    public record Observed(String targetId, BrowserTargetPolicy.Observation observation) {
        public Observed {
            text(targetId, 200);
            if (observation == null) throw failure("BROWSER_TARGET_OBSERVATION_INVALID");
        }

        public String key() { return targetId + "\n" + observation.kind() + "\n" + observation.origin(); }

        @Override public String toString() { return "BrowserTargetObserved[redacted]"; }
    }

    /** Authority-relevant dependency identity excludes native generation and observation TTL. */
    public record Requirement(String targetId, String origin, String kind, List<String> addresses, boolean privateNetwork) {
        public Requirement {
            text(targetId, 200);
            origin = BrowserTargetPolicy.canonicalOrigin(origin);
            if (!Set.of("DOCUMENT", "PRIVATE_RESOURCE").contains(kind)) throw failure("BROWSER_TARGET_POLICY_INVALID");
            addresses = BrowserTargetPolicy.addresses(addresses);
            if (addresses.isEmpty() || "PRIVATE_RESOURCE".equals(kind) && !privateNetwork) throw failure("BROWSER_TARGET_POLICY_INVALID");
        }

        public String key() { return targetId + "\n" + kind + "\n" + origin; }

        @Override public String toString() { return "BrowserTargetRequirement[redacted]"; }
    }

    /** Immutable definition receipts retain older published versions without silently upgrading their target scope. */
    public record DefinitionReceipt(int draftVersion, String definitionHash, String dependencyFingerprint, List<Requirement> requirements) {
        public DefinitionReceipt {
            if (draftVersion < 1 || definitionHash == null || !definitionHash.matches("[a-f0-9]{64}") || requirements == null || requirements.size() > 128) {
                throw failure("BROWSER_TARGET_REVIEW_INVALID");
            }
            requirements = canonicalRequirements(requirements);
            if (!requirementsFingerprint(requirements).equals(dependencyFingerprint)) throw failure("BROWSER_TARGET_REVIEW_INVALID");
        }

        public String key() { return draftVersion + "\n" + definitionHash + "\n" + dependencyFingerprint; }

        @Override public String toString() { return "BrowserDefinitionReceipt[redacted]"; }
    }

    /** Independent revisions prevent background observation from changing native permission epochs. */
    public record Stored(long revision, List<Rule> rules, long observationsRevision, List<Observed> observations, List<DefinitionReceipt> receipts) {
        public Stored(long revision, List<Rule> rules, long observationsRevision, List<Observed> observations) {
            this(revision, rules, observationsRevision, observations, List.of());
        }

        public Stored {
            rules = List.copyOf(rules);
            observations = List.copyOf(observations);
            receipts = List.copyOf(receipts);
        }
    }

    public Stored read(Subject subject) {
        try {
            return sql.query("select workspace_id,owner_principal,root_flow_id,collector_zone,realm_fingerprint,policy_revision,"
                    + "rules_json,observations_revision,observations_json,reviewed_definitions_json from hzb_browser_target_policy where partition_key=?", (row, index) -> {
                        if (!subject.owner().workspace().equals(row.getString("workspace_id"))
                                || !subject.owner().principal().equals(row.getString("owner_principal"))
                                || !subject.rootFlowId().equals(row.getString("root_flow_id"))
                                || !subject.collectorZone().equals(row.getString("collector_zone"))
                                || !subject.realmFingerprint().equals(row.getString("realm_fingerprint"))
                                || row.getLong("policy_revision") < 0 || row.getLong("observations_revision") < 0) {
                            throw failure("BROWSER_TARGET_POLICY_CORRUPT");
                        }
                        var storedRules = rules(readJson(row.getString("rules_json"), new TypeReference<List<Rule>>() { }));
                        var storedObservations = observations(readJson(row.getString("observations_json"), new TypeReference<List<Observed>>() { }));
                        var receipts = receipts(readJson(row.getString("reviewed_definitions_json"), new TypeReference<List<DefinitionReceipt>>() { }));
                        return new Stored(row.getLong("policy_revision"), storedRules, row.getLong("observations_revision"), storedObservations, receipts);
                    }, key(subject)).stream().findFirst().orElseGet(() -> new Stored(0, List.of(), 0, List.of()));
        } catch (DataAccessException unavailable) {
            throw failure("BROWSER_TARGET_POLICY_UNAVAILABLE");
        }
    }

    public Stored replace(Subject subject, long expectedRevision, List<Rule> values, String actor, long now) {
        return replace(subject, expectedRevision, null, values, actor, now);
    }

    /** A review commits only if both permission and complete dependency metadata still match its frozen snapshot. */
    public synchronized Stored replace(Subject subject, long expectedRevision, Long expectedObservationsRevision, List<Rule> values, String actor, long now) {
        return replace(subject, expectedRevision, expectedObservationsRevision, values, null, actor, now);
    }

    public synchronized Stored replace(Subject subject, long expectedRevision, Long expectedObservationsRevision, List<Rule> values,
                                       List<DefinitionReceipt> definitions, String actor, long now) {
        if (expectedRevision < 0 || expectedRevision == Long.MAX_VALUE || !subject.owner().principal().equals(actor) || now < 0) {
            throw failure("BROWSER_TARGET_POLICY_INVALID");
        }
        var canonical = rules(values);
        String encoded = writeJson(canonical);
        var previous = read(subject);
        var oldRules = previous.rules().stream().collect(java.util.stream.Collectors.toMap(Rule::key, value -> value));
        var newRules = canonical.stream().collect(java.util.stream.Collectors.toMap(Rule::key, value -> value));
        var definitionsToKeep = definitions == null ? previous.receipts() : definitions;
        var retained = receipts(definitionsToKeep.stream().filter(value -> value.requirements().stream().allMatch(requirement ->
                supports(newRules.get(requirement.key()), requirement, now)
                        && (definitions != null || supports(oldRules.get(requirement.key()), requirement, now)))).toList());
        try {
            long reviewedAt = Math.max(now, Math.addExact(sql.queryForObject("select coalesce(max(reviewed_at),0) from hzb_browser_target_policy"
                    + " where workspace_id=? and owner_principal=? and root_flow_id=? and collector_zone=?", Long.class, subject.owner().workspace(),
                    subject.owner().principal(), subject.rootFlowId(), subject.collectorZone()), 1));
            String update = "update hzb_browser_target_policy set policy_revision=?,rules_json=?,updated_by=?,updated_at=?,reviewed_at=?,reviewed_definitions_json=?"
                    + " where partition_key=? and policy_revision=?";
            int changed = expectedObservationsRevision == null
                    ? sql.update(update, expectedRevision + 1, encoded, actor, now, reviewedAt, writeJson(retained), key(subject), expectedRevision)
                    : sql.update(update + " and observations_revision=?", expectedRevision + 1, encoded, actor, now, reviewedAt, writeJson(retained),
                            key(subject), expectedRevision, expectedObservationsRevision);
            if (changed == 0) {
                if (expectedObservationsRevision != null) throw failure("BROWSER_TARGET_REVIEW_STALE");
                if (expectedRevision != 0) throw failure("BROWSER_TARGET_POLICY_CONFLICT");
                insert(subject, 1, encoded, 0, "[]", actor, now);
                sql.update("update hzb_browser_target_policy set reviewed_at=? where partition_key=?", reviewedAt, key(subject));
            }
            return read(subject);
        } catch (DuplicateKeyException conflict) {
            throw failure("BROWSER_TARGET_POLICY_CONFLICT");
        } catch (DataAccessException unavailable) {
            throw failure("BROWSER_TARGET_POLICY_UNAVAILABLE");
        }
    }

    public Stored observe(Subject subject, List<Observed> incoming, long now) {
        var additions = observations(incoming);
        for (int attempt = 0; attempt < 3; attempt++) {
            var previous = read(subject);
            var merged = new TreeMap<String, Observed>();
            previous.observations().forEach(value -> merged.put(value.key(), value));
            additions.forEach(value -> merged.put(value.key(), value));
            var values = observations(List.copyOf(merged.values()));
            if (values.equals(previous.observations())) return previous;
            if (previous.observationsRevision() == Long.MAX_VALUE) throw failure("BROWSER_TARGET_POLICY_LIMIT");
            try {
                int changed = sql.update("update hzb_browser_target_policy set observations_revision=?,observations_json=?,updated_at=?,last_observed_at=?"
                                + " where partition_key=? and observations_revision=?", previous.observationsRevision() + 1,
                        writeJson(values), now, now, key(subject), previous.observationsRevision());
                if (changed != 0) return read(subject);
                insert(subject, 0, "[]", 1, writeJson(values), subject.owner().principal(), now);
                sql.update("update hzb_browser_target_policy set last_observed_at=? where partition_key=?", now, key(subject));
                return read(subject);
            } catch (DuplicateKeyException retry) {
                // Another metadata or policy writer created the row. Re-read without changing its policy revision.
            } catch (DataAccessException unavailable) {
                throw failure("BROWSER_TARGET_POLICY_UNAVAILABLE");
            }
        }
        throw failure("BROWSER_TARGET_OBSERVATION_CONFLICT");
    }

    private void insert(Subject subject, long revision, String rules, long observationsRevision, String observations, String actor, long now) {
        sql.update("insert into hzb_browser_target_policy(partition_key,workspace_id,owner_principal,root_flow_id,collector_zone,realm_fingerprint,"
                        + "policy_revision,rules_json,observations_revision,observations_json,reviewed_definitions_json,updated_by,updated_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
                key(subject), subject.owner().workspace(), subject.owner().principal(), subject.rootFlowId(), subject.collectorZone(),
                subject.realmFingerprint(), revision, rules, observationsRevision, observations, "[]", actor, now);
    }

    private static List<Rule> rules(List<Rule> values) {
        if (values == null || values.size() > RULE_LIMIT) throw failure("BROWSER_TARGET_POLICY_LIMIT");
        var result = new TreeMap<String, Rule>();
        for (var value : values) {
            if (value == null || result.put(value.key(), value) != null) throw failure("BROWSER_TARGET_POLICY_CORRUPT");
        }
        var pins = new java.util.HashMap<String, Rule>();
        for (var value : result.values()) {
            if (value.decision() != BrowserDomainPolicy.Decision.ALLOW) continue;
            var previous = pins.putIfAbsent(value.targetId() + "\n" + value.origin(), value);
            if (previous != null && (!previous.addresses().equals(value.addresses()) || previous.privateNetwork() != value.privateNetwork())) {
                throw failure("BROWSER_TARGET_POLICY_CONFLICT");
            }
        }
        return List.copyOf(result.values());
    }

    private static List<Observed> observations(List<Observed> values) {
        if (values == null || values.size() > OBSERVATION_LIMIT) throw failure("BROWSER_TARGET_OBSERVATION_LIMIT");
        var result = new TreeMap<String, Observed>();
        for (var value : values) {
            if (value == null || result.put(value.key(), value) != null) throw failure("BROWSER_TARGET_POLICY_CORRUPT");
        }
        return List.copyOf(result.values());
    }

    public static Requirement requirement(Rule rule) {
        return new Requirement(rule.targetId(), rule.origin(), rule.kind(), rule.addresses(), rule.privateNetwork());
    }

    private static boolean supports(Rule rule, Requirement requirement, long now) {
        return rule != null && rule.decision() == BrowserDomainPolicy.Decision.ALLOW && (rule.expiresAt() == 0 || rule.expiresAt() > now)
                && requirement(rule).equals(requirement);
    }

    public static List<Requirement> requirements(List<Observed> observations, Set<String> targets) {
        return canonicalRequirements(observations.stream().filter(value -> targets.contains(value.targetId())
                && !"PUBLIC_RESOURCE".equals(value.observation().kind())).map(value -> new Requirement(value.targetId(), value.observation().origin(),
                value.observation().kind(), value.observation().addresses(), value.observation().privateNetwork())).toList());
    }

    public static String requirementsFingerprint(List<Requirement> requirements) { return CryptoUtils.sha256Hex(writeJson(canonicalRequirements(requirements))); }

    private static List<Requirement> canonicalRequirements(List<Requirement> requirements) {
        if (requirements == null || requirements.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
        var values = new TreeMap<String, Requirement>();
        for (var requirement : requirements) if (requirement == null || values.put(requirement.key(), requirement) != null) throw failure("BROWSER_TARGET_POLICY_INVALID");
        return List.copyOf(values.values());
    }

    private static List<DefinitionReceipt> receipts(List<DefinitionReceipt> values) {
        if (values == null || values.size() > 128) throw failure("BROWSER_TARGET_LIMIT");
        var receipts = new TreeMap<String, DefinitionReceipt>();
        for (var value : values) if (value == null || receipts.put(value.key(), value) != null) throw failure("BROWSER_TARGET_REVIEW_INVALID");
        var result = List.copyOf(receipts.values());
        if (writeJson(result).length() > 1_048_576) throw failure("BROWSER_TARGET_LIMIT");
        return result;
    }

    private static byte[] key(Subject subject) {
        return HexFormat.of().parseHex(CryptoUtils.sha256Hex(writeJson(List.of(subject.owner().workspace(), subject.owner().principal(),
                subject.rootFlowId(), subject.collectorZone(), subject.realmFingerprint()))));
    }

    private static String writeJson(Object value) {
        try { return JSON.writeValueAsString(value); }
        catch (java.io.IOException invalid) { throw failure("BROWSER_TARGET_POLICY_INVALID"); }
    }

    private static <T> T readJson(String value, TypeReference<T> type) {
        if (value == null || value.length() > 1_048_576) throw failure("BROWSER_TARGET_POLICY_CORRUPT");
        try { return JSON.readValue(value, type); }
        catch (java.io.IOException | RuntimeException corrupt) { throw failure("BROWSER_TARGET_POLICY_CORRUPT"); }
    }

    private static void text(String value, int max) {
        if (value == null || value.isBlank() || value.length() > max || value.chars().anyMatch(Character::isISOControl)) {
            throw failure("BROWSER_TARGET_BINDING_INVALID");
        }
    }
}
