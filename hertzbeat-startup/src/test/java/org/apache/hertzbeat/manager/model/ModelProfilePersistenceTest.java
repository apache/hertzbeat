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
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import org.apache.hertzbeat.common.entity.dto.ModelProviderConfig;
import org.apache.hertzbeat.manager.dao.ModelCredentialRevisionDao;
import org.apache.hertzbeat.manager.dao.ModelProfileDao;
import org.apache.hertzbeat.manager.dao.ModelProfileRevisionDao;
import org.apache.hertzbeat.manager.service.ModelProviderConfigurationService;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.orm.jpa.LocalContainerEntityManagerFactoryBean;
import org.springframework.orm.jpa.SharedEntityManagerCreator;
import org.springframework.orm.jpa.persistenceunit.PersistenceManagedTypes;
import org.springframework.orm.jpa.vendor.HibernateJpaVendorAdapter;
import org.springframework.transaction.support.TransactionTemplate;

/** Real isolated H2 migration, commit, concurrent publication and immutable credential proof. */
class ModelProfilePersistenceTest {
    @Test
    void publicB200SchemaAndTransactionsPreservePublishedRevisionsAcrossCompetingUpdates() throws Exception {
        var source = PublicB200Schema.fresh("profile");
        var factory = new LocalContainerEntityManagerFactoryBean();
        factory.setDataSource(source);
        factory.setManagedTypes(PersistenceManagedTypes.of(List.of(ModelProfile.class.getName(),
                ModelProfileRevision.class.getName(), ModelCredentialRevision.class.getName()), List.of()));
        factory.setJpaVendorAdapter(new HibernateJpaVendorAdapter());
        factory.setJpaPropertyMap(Map.of("hibernate.hbm2ddl.auto", "validate"));
        factory.afterPropertiesSet();
        var emf = factory.getObject();
        try {
            var repositories = new JpaRepositoryFactory(SharedEntityManagerCreator.createSharedEntityManager(emf));
            var providers = mock(ModelProviderConfigurationService.class);
            when(providers.getConfiguration(anyString())).thenReturn(new ModelProviderConfig("source", "openai-compatible", "custom",
                    "https://models.example/v2", "synthetic-model", "synthetic-credential", null, "chat-completions"));
            var service = new ModelProfileService(providers, repositories.getRepository(ModelProfileDao.class),
                    repositories.getRepository(ModelProfileRevisionDao.class), repositories.getRepository(ModelCredentialRevisionDao.class));
            var transaction = new TransactionTemplate(new JpaTransactionManager(emf));
            var first = transaction.execute(status -> service.publish(null,
                    new ModelProfileService.Publish("Vision", "source", "VISION", "qwen3.6", null)));
            try (var pool = Executors.newFixedThreadPool(2)) {
                var results = pool.invokeAll(List.of(() -> update(transaction, service, first.profileId()),
                        () -> update(transaction, service, first.profileId())));
                assertEquals(List.of("MODEL_PROFILE_VERSION_CONFLICT", "PUBLISHED"),
                        results.stream().map(future -> {
                            try {
                                return future.get();
                            } catch (Exception failure) {
                                throw new AssertionError(failure);
                            }
                        }).sorted().toList());
            }
            assertEquals("synthetic-credential", service.resolve(first.revisionId(), "VISION").getApiKey());
            var sql = new JdbcTemplate(source);
            sql.execute("alter table hzb_model_profile_revision add constraint fixture_version_limit check (revision_number < 3)");
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class, () -> transaction.execute(status ->
                    service.publish(first.profileId(), new ModelProfileService.Publish("Rejected", "source", "VISION", "qwen3.6", 2))));
            assertEquals(2, sql.queryForObject("select current_version from hzb_model_profile where id=?",
                    Integer.class, first.profileId()));
            assertEquals(2, sql.queryForObject("select count(*) from hzb_model_profile_revision", Integer.class));
            assertEquals(2, sql.queryForObject("select count(*) from hzb_model_credential_revision", Integer.class));
            assertFalse(sql.queryForList("select encrypted_value from hzb_model_credential_revision", String.class)
                    .stream().anyMatch(value -> value.contains("synthetic-credential")));
        } finally {
            factory.destroy();
            new JdbcTemplate(source).execute("DROP ALL OBJECTS");
        }
    }

    private static String update(TransactionTemplate transaction, ModelProfileService service, String id) {
        try {
            transaction.execute(status -> service.publish(id,
                    new ModelProfileService.Publish("Vision", "source", "VISION", "qwen3.6", 1)));
            return "PUBLISHED";
        } catch (ModelProfileService.ProfileException conflict) {
            return conflict.code();
        }
    }
}
