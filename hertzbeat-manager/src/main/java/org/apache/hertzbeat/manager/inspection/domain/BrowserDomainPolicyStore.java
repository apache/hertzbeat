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

import com.google.gson.JsonObject;
import com.google.gson.stream.JsonReader;
import com.google.gson.stream.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;

/** Durable permanent rules; each partition retains its revision even when its last rule is removed. */
public final class BrowserDomainPolicyStore {
    static final int RULE_LIMIT = 128;
    private final JdbcTemplate sql;

    public BrowserDomainPolicyStore(JdbcTemplate sql) { this.sql = Objects.requireNonNull(sql); }

    BrowserDomainPolicy.Rules read(BrowserDomainPolicy.Partition partition) {
        try {
            return sql.query("select workspace_id,collector_identity,policy_revision,rules_json from hzb_browser_domain_policy where partition_key=?",
                    (row, index) -> {
                        if (!partition.workspace().equals(row.getString("workspace_id"))
                                || !partition.collector().equals(row.getString("collector_identity")) || row.getLong("policy_revision") < 1) {
                            throw failure("BROWSER_DOMAIN_POLICY_CORRUPT");
                        }
                        return new BrowserDomainPolicy.Rules(row.getLong("policy_revision"), decode(row.getString("rules_json")));
                    }, key(partition)).stream().findFirst().orElseGet(() -> new BrowserDomainPolicy.Rules(0, Map.of()));
        } catch (DataAccessException exception) {
            throw failure("BROWSER_DOMAIN_POLICY_UNAVAILABLE");
        }
    }

    BrowserDomainPolicy.Rules replace(BrowserDomainPolicy.Partition partition, long revision,
                                     Map<String, BrowserDomainPolicy.Decision> origins, String actor, long now) {
        if (revision < 0 || revision == Long.MAX_VALUE || actor == null || actor.isBlank() || actor.length() > 256 || now < 0) {
            throw failure("BROWSER_DOMAIN_POLICY_INVALID");
        }
        Map<String, BrowserDomainPolicy.Decision> snapshot = origins == null ? null : Map.copyOf(origins);
        String json = encode(snapshot);
        long next = revision + 1;
        try {
            if (revision == 0) {
                sql.update("insert into hzb_browser_domain_policy(partition_key,workspace_id,collector_identity,policy_revision,rules_json,updated_by,updated_at)"
                        + " values(?,?,?,?,?,?,?)", key(partition), partition.workspace(), partition.collector(), next, json, actor, now);
            } else if (sql.update("update hzb_browser_domain_policy set policy_revision=?,rules_json=?,updated_by=?,updated_at=?"
                    + " where partition_key=? and policy_revision=?", next, json, actor, now, key(partition), revision) != 1) {
                throw failure("BROWSER_DOMAIN_POLICY_CONFLICT");
            }
        } catch (DuplicateKeyException exception) {
            throw failure("BROWSER_DOMAIN_POLICY_CONFLICT");
        } catch (DataAccessException exception) {
            throw failure("BROWSER_DOMAIN_POLICY_UNAVAILABLE");
        }
        return new BrowserDomainPolicy.Rules(next, snapshot);
    }

    private static String encode(Map<String, BrowserDomainPolicy.Decision> origins) {
        if (origins == null || origins.size() > RULE_LIMIT) throw failure("BROWSER_DOMAIN_POLICY_LIMIT");
        var result = new JsonObject();
        for (var entry : new TreeMap<>(origins).entrySet()) {
            if (!BrowserDomainOrigin.canonical(entry.getKey()).equals(entry.getKey()) || entry.getValue() == null) {
                throw failure("BROWSER_DOMAIN_POLICY_INVALID");
            }
            result.addProperty(entry.getKey(), entry.getValue().name());
        }
        return result.toString();
    }

    private static Map<String, BrowserDomainPolicy.Decision> decode(String json) {
        if (json == null || json.length() > 60000) throw failure("BROWSER_DOMAIN_POLICY_CORRUPT");
        try (var reader = new JsonReader(new StringReader(json))) {
            reader.setLenient(false);
            reader.beginObject();
            var result = new TreeMap<String, BrowserDomainPolicy.Decision>();
            while (reader.hasNext()) {
                String origin = reader.nextName();
                if (result.size() >= RULE_LIMIT || result.containsKey(origin) || !BrowserDomainOrigin.canonical(origin).equals(origin)
                        || reader.peek() != JsonToken.STRING) throw failure("BROWSER_DOMAIN_POLICY_CORRUPT");
                result.put(origin, BrowserDomainPolicy.Decision.valueOf(reader.nextString()));
            }
            reader.endObject();
            if (reader.peek() != JsonToken.END_DOCUMENT) throw failure("BROWSER_DOMAIN_POLICY_CORRUPT");
            return result;
        } catch (IOException | RuntimeException exception) {
            throw failure("BROWSER_DOMAIN_POLICY_CORRUPT");
        }
    }

    private static byte[] key(BrowserDomainPolicy.Partition partition) {
        try {
            // Hashing an unambiguous tuple preserves exact workspace identity under every database collation.
            return MessageDigest.getInstance("SHA-256").digest((partition.workspace().length() + ":" + partition.workspace()
                    + partition.collector()).getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA256_UNAVAILABLE");
        }
    }
}
