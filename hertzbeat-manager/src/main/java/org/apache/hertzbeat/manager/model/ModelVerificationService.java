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

package org.apache.hertzbeat.manager.model;

import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.function.LongSupplier;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/** Connection receipts are tied to the immutable configuration tested, not a mutable provider. */
@Service
public class ModelVerificationService {
    private static final Set<String> IDENTITY_BOUND_PROVIDERS = Set.of("chatgpt-plan", "bedrock-iam");
    private static final String TEXT_CONNECTION_ONLY = "TEXT_CONNECTION_ONLY";

    private final ModelProfileService profiles;

    private final ObjectProvider<ModelProfileProbe> probes;

    private final JdbcTemplate sql;

    private final TransactionTemplate transactions;

    private final LongSupplier clock;

    @Autowired
    public ModelVerificationService(ModelProfileService profiles, ObjectProvider<ModelProfileProbe> probes,
                                    JdbcTemplate sql, TransactionTemplate transactions) {
        this(profiles, probes, sql, transactions, System::currentTimeMillis);
    }

    ModelVerificationService(ModelProfileService profiles, ObjectProvider<ModelProfileProbe> probes,
                             JdbcTemplate sql, TransactionTemplate transactions, LongSupplier clock) {
        this.profiles = profiles;
        this.probes = probes;
        this.sql = sql;
        this.transactions = transactions;
        this.clock = Objects.requireNonNull(clock);
    }

    public List<Receipt> list() {
        return sql.query("select * from hzb_model_verification", (row, index) -> new Receipt(
                row.getString("revision_id"), row.getString("status"), row.getLong("elapsed_ms"), row.getLong("checked_at")));
    }

    public Receipt test(String owner, String revision) {
        var profile = profiles.view(revision);
        if (IDENTITY_BOUND_PROVIDERS.contains(profile.providerType())) {
            throw new ModelProfileService.ProfileException("UNSUPPORTED_MODEL_PROVIDER");
        }
        var probe = probes.getIfAvailable();
        if (probe == null) {
            throw new ModelProfileService.ProfileException("MODEL_TEST_UNAVAILABLE");
        }
        var configuration = profiles.resolve(revision, profile.capability());
        ModelProfileProbe.Result result;
        try {
            result = probe.test(owner, configuration);
        } finally {
            configuration.setApiKey(null);
        }
        if (result == null || result.status() == null || !result.status().matches("[A-Z_]{1,64}")
                || result.elapsedMs() < 0) {
            throw new ModelProfileService.ProfileException("MODEL_TEST_UNAVAILABLE");
        }
        String status = "OK".equals(result.status()) && "VISION".equals(profile.capability())
                ? TEXT_CONNECTION_ONLY : result.status();
        return transactions.execute(transaction -> {
            // Serialize writes for this immutable revision without holding a database lock during network I/O.
            sql.queryForList("select id from hzb_model_profile_revision where id=? for update", revision);
            var receipt = new Receipt(revision, status, result.elapsedMs(), clock.getAsLong());
            sql.update("delete from hzb_model_verification where revision_id=?", revision);
            sql.update("insert into hzb_model_verification(revision_id,status,elapsed_ms,checked_at) values(?,?,?,?)",
                    receipt.revisionId(), receipt.status(), receipt.elapsedMs(), receipt.checkedAt());
            return receipt;
        });
    }

    /** Public metadata or a typed internal boundary. */
    public record Receipt(String revisionId, String status, long elapsedMs, long checkedAt) { }
}
