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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.LongSupplier;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.transaction.support.TransactionTemplate;

class ModelVerificationServiceTest {
    private static final String REVISION = "profile-00000000-0000-0000-0000-000000000000@1";

    private final ModelProfileService profiles = mock(ModelProfileService.class);
    private final ModelProfileProbe probe = mock(ModelProfileProbe.class);
    private final ObjectProvider<ModelProfileProbe> probes = mock(ObjectProvider.class);
    private final DriverManagerDataSource source =
            new DriverManagerDataSource("jdbc:h2:mem:verification-" + UUID.randomUUID()
                    + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
    private final JdbcTemplate sql = new JdbcTemplate(source);
    private final ModelProviderConfig configuration = newConfiguration();
    private ModelVerificationService service;

    @BeforeEach
    void setUp() {
        sql.execute("create table hzb_model_profile_revision(id varchar(64) primary key)");
        sql.execute("create table hzb_model_verification(revision_id varchar(64) primary key,"
                + "status varchar(64) not null,elapsed_ms bigint not null,checked_at bigint not null)");
        sql.update("insert into hzb_model_profile_revision values(?)", REVISION);
        when(probes.getIfAvailable()).thenReturn(probe);
        service = new ModelVerificationService(profiles, probes, sql,
                new TransactionTemplate(new DataSourceTransactionManager(source)));
    }

    @Test
    void languageProbePersistsOnlySafeReceiptAndClearsTransientCredential() {
        when(profiles.view(REVISION)).thenReturn(profile("LANGUAGE"));
        when(profiles.resolve(REVISION, "LANGUAGE")).thenReturn(configuration);
        when(probe.test("administrator", configuration)).thenReturn(new ModelProfileProbe.Result("OK", 17));

        var receipt = service.test("administrator", REVISION);

        assertEquals("OK", receipt.status());
        assertEquals(REVISION, receipt.revisionId());
        assertNull(configuration.getApiKey());
        assertEquals(1, service.list().size());
        assertEquals(17L, sql.queryForObject(
                "select elapsed_ms from hzb_model_verification where revision_id=?", Long.class, REVISION));
        assertEquals(4, sql.queryForObject(
                "select count(*) from information_schema.columns where table_name='HZB_MODEL_VERIFICATION'",
                Integer.class));
    }

    @Test
    void successfulTextProbeDoesNotClaimVisionCapability() {
        when(profiles.view(REVISION)).thenReturn(profile("VISION"));
        when(profiles.resolve(REVISION, "VISION")).thenReturn(configuration);
        when(probe.test("administrator", configuration)).thenReturn(new ModelProfileProbe.Result("OK", 19));

        var receipt = service.test("administrator", REVISION);

        assertEquals("TEXT_CONNECTION_ONLY", receipt.status());
        assertEquals("TEXT_CONNECTION_ONLY", service.list().getFirst().status());
        assertNull(configuration.getApiKey());
    }

    @Test
    void identityBoundProviderIsRejectedWithoutResolvingOrProbing() {
        when(profiles.view(REVISION)).thenReturn(profile("LANGUAGE", "chatgpt-plan", true, false));

        var failure = assertThrows(ModelProfileService.ProfileException.class,
                () -> service.test("administrator", REVISION));

        assertEquals("UNSUPPORTED_MODEL_PROVIDER", failure.code());
        verify(profiles, never()).resolve(any(), any());
        verify(probe, never()).test(any(), any());
    }

    @Test
    void revokedCredentialNeverReachesTheProbeAndKeepsThePriorReceipt() {
        when(profiles.view(REVISION)).thenReturn(profile("LANGUAGE", "openai-compatible", true, true));
        when(profiles.resolve(REVISION, "LANGUAGE"))
                .thenThrow(new ModelProfileService.ProfileException("MODEL_CREDENTIAL_REVOKED"));

        var failure = assertThrows(ModelProfileService.ProfileException.class,
                () -> service.test("administrator", REVISION));

        assertEquals("MODEL_CREDENTIAL_REVOKED", failure.code());
        verify(probe, never()).test(any(), any());
        assertEquals(0, service.list().size());
    }

    @Test
    void probeFailureClearsTheSecretAndDoesNotReplaceAnExistingReceipt() {
        sql.update("insert into hzb_model_verification values(?,?,?,?)", REVISION, "OK", 9L, 5L);
        when(profiles.view(REVISION)).thenReturn(profile("LANGUAGE"));
        when(profiles.resolve(REVISION, "LANGUAGE")).thenReturn(configuration);
        when(probe.test("administrator", configuration)).thenThrow(new IllegalStateException("synthetic failure"));

        assertThrows(IllegalStateException.class, () -> service.test("administrator", REVISION));

        assertNull(configuration.getApiKey());
        assertEquals("OK", service.list().getFirst().status());
    }

    @Test
    void concurrentReceiptsUseLockOrderForTheFinalTimestamp() throws Exception {
        var concurrentSource = new DriverManagerDataSource(
                "jdbc:h2:mem:verification-concurrency-" + UUID.randomUUID() + ";MODE=MySQL;DB_CLOSE_DELAY=-1", "sa", "");
        var orderedSql = new DelayedLockJdbcTemplate(concurrentSource);
        orderedSql.execute("create table hzb_model_profile_revision(id varchar(64) primary key)");
        orderedSql.execute("create table hzb_model_verification(revision_id varchar(64) primary key,"
                + "status varchar(64) not null,elapsed_ms bigint not null,checked_at bigint not null)");
        orderedSql.update("insert into hzb_model_profile_revision values(?)", REVISION);
        when(profiles.view(REVISION)).thenReturn(profile("LANGUAGE"));
        when(profiles.resolve(REVISION, "LANGUAGE")).thenAnswer(ignored -> newConfiguration());
        when(probe.test(eq("earlier-probe"), any())).thenReturn(new ModelProfileProbe.Result("EARLIER_RESULT", 11));
        when(probe.test(eq("lock-winner"), any())).thenReturn(new ModelProfileProbe.Result("LOCK_WINNER", 7));
        AtomicLong nextTimestamp = new AtomicLong();
        LongSupplier clock = () -> nextTimestamp.addAndGet(100);
        var concurrentService = new ModelVerificationService(profiles, probes, orderedSql,
                new TransactionTemplate(new DataSourceTransactionManager(concurrentSource)), clock);
        ExecutorService delayedExecutor = Executors.newSingleThreadExecutor(runnable ->
                new Thread(runnable, "receipt-later"));
        ExecutorService winnerExecutor = Executors.newSingleThreadExecutor(runnable ->
                new Thread(runnable, "receipt-first"));
        try {
            Future<ModelVerificationService.Receipt> delayed = delayedExecutor.submit(
                    () -> concurrentService.test("earlier-probe", REVISION));
            assertTrue(orderedSql.awaitDelayedThreadAtLock(), "earlier probe must reach its serialized write");

            Future<ModelVerificationService.Receipt> winner = winnerExecutor.submit(
                    () -> concurrentService.test("lock-winner", REVISION));
            var winnerReceipt = winner.get(5, TimeUnit.SECONDS);
            assertEquals("LOCK_WINNER", winnerReceipt.status());
            assertEquals(100, winnerReceipt.checkedAt());
            assertEquals("LOCK_WINNER", orderedSql.queryForObject(
                    "select status from hzb_model_verification where revision_id=?", String.class, REVISION));

            orderedSql.releaseDelayedThread();
            var delayedReceipt = delayed.get(5, TimeUnit.SECONDS);
            assertEquals("EARLIER_RESULT", delayedReceipt.status());
            assertEquals(200, delayedReceipt.checkedAt());
            assertEquals("EARLIER_RESULT", concurrentService.list().getFirst().status());
            assertEquals(200L, orderedSql.queryForObject(
                    "select checked_at from hzb_model_verification where revision_id=?", Long.class, REVISION));
        } finally {
            orderedSql.releaseDelayedThread();
            delayedExecutor.shutdownNow();
            winnerExecutor.shutdownNow();
        }
    }

    @Test
    void springSelectsTheProductionConstructorUnambiguously() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(ModelProfileService.class, () -> mock(ModelProfileService.class));
            context.registerBean(JdbcTemplate.class, () -> mock(JdbcTemplate.class));
            context.registerBean(TransactionTemplate.class, () -> mock(TransactionTemplate.class));
            context.register(ModelVerificationService.class);

            context.refresh();

            assertNotNull(context.getBean(ModelVerificationService.class));
        }
    }

    private static ModelProviderConfig newConfiguration() {
        return new ModelProviderConfig("provider", "openai-compatible", "custom", "https://example.test/v1",
                "synthetic-model", "synthetic-transient-secret", null, "chat-completions");
    }

    private static ModelProfileRevision.View profile(String capability) {
        return profile(capability, "openai-compatible", true, false);
    }

    private static ModelProfileRevision.View profile(String capability, String providerType,
                                                     boolean credentialConfigured, boolean credentialRevoked) {
        return new ModelProfileRevision.View(REVISION, "profile-00000000-0000-0000-0000-000000000000", 1,
                "Synthetic", "provider", providerType, "https://example.test/v1", "synthetic-model",
                "chat-completions", capability, "VISION".equals(capability) ? "qwen3.6" : null,
                credentialConfigured, credentialRevoked, "UNVERIFIED", 1);
    }

    private static final class DelayedLockJdbcTemplate extends JdbcTemplate {
        private final CountDownLatch delayedThreadAtLock = new CountDownLatch(1);

        private final CountDownLatch releaseDelayedThread = new CountDownLatch(1);

        private DelayedLockJdbcTemplate(DriverManagerDataSource source) {
            super(source);
        }

        @Override
        public List<Map<String, Object>> queryForList(String sql, Object... args) {
            if ("select id from hzb_model_profile_revision where id=? for update".equals(sql)
                    && "receipt-later".equals(Thread.currentThread().getName())) {
                delayedThreadAtLock.countDown();
                await(releaseDelayedThread);
            }
            return super.queryForList(sql, args);
        }

        private boolean awaitDelayedThreadAtLock() throws InterruptedException {
            return delayedThreadAtLock.await(5, TimeUnit.SECONDS);
        }

        private void releaseDelayedThread() {
            releaseDelayedThread.countDown();
        }

        private static void await(CountDownLatch latch) {
            try {
                if (!latch.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("Timed out waiting for test lock");
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Interrupted while waiting for test lock", interrupted);
            }
        }
    }
}
