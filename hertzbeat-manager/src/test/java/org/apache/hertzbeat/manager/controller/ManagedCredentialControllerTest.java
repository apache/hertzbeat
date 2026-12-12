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

package org.apache.hertzbeat.manager.controller;

import static java.nio.charset.StandardCharsets.UTF_8;
import static org.apache.hertzbeat.common.constants.CommonConstants.FAIL_CODE;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import java.net.URI;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.apache.hertzbeat.common.util.AesUtil;
import org.apache.hertzbeat.manager.credential.CredentialCipher;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService;
import org.apache.hertzbeat.manager.credential.ManagedCredentialService.CredentialException;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.manager.test.PublicB200Schema;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.UriUtils;

class ManagedCredentialControllerTest {

    private static final String BASE = "/api/managed-credentials";
    private static final String CREATE = """
            {"name":"Login","kind":"WEB_LOGIN","targetOrigin":"https://login.test",
             "username":"fixture-user","password":"fixture-secret","expectedVersion":0}
            """;
    private static final String TARGET = "{\"targetOrigin\":\"https://example.test/login\"}";
    private final SubjectSum subject = mock(SubjectSum.class);

    @BeforeEach
    void bindAdmin() {
        when(subject.getRoles()).thenReturn(List.of("admin"));
        when(subject.getPrincipal()).thenReturn("operator");
        SurenessContextHolder.bindSubject(subject);
    }

    @AfterEach
    void clearSubject() {
        SurenessContextHolder.clear();
    }

    private static MockMvc mvc(ManagedCredentialService service) {
        return MockMvcBuilders.standaloneSetup(new ManagedCredentialController(service))
                .setControllerAdvice(new GlobalExceptionHandler(), new ManagedCredentialControllerAdvice())
                .alwaysExpect(content().string(not(containsString("fixture-"))))
                .build();
    }

    @Test
    void deniesAllNonAdminOperationsAndWritesWithoutAnActor() throws Exception {
        var service = mock(ManagedCredentialService.class);
        var mvc = mvc(service);
        when(subject.getRoles()).thenReturn(List.of("user"));
        String revision = BASE + "/revisions/cred:example@1";
        for (var request : List.of(get(BASE), get(revision), post(BASE).content(CREATE),
                post(BASE + "/example/revisions").content(CREATE),
                post(BASE + "/example/revoke").content("{\"expectedVersion\":1}"),
                post(revision + "/targets").content(TARGET), post(revision + "/targets/grant:example/revoke"))) {
            mvc.perform(request.contentType(MediaType.APPLICATION_JSON)).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.msg").value("CREDENTIAL_ADMIN_REQUIRED"));
        }
        when(subject.getRoles()).thenReturn(List.of("admin"));
        when(subject.getPrincipal()).thenReturn(null);
        mvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON).content(CREATE))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.msg").value("CREDENTIAL_ADMIN_REQUIRED"));
        SurenessContextHolder.clear();
        mvc.perform(get(BASE)).andExpect(status().isForbidden());
        verifyNoInteractions(service);
    }

    @Test
    void doesNotReflectInvalidInputOrInternalDiagnostics() throws Exception {
        var service = mock(ManagedCredentialService.class);
        var mvc = mvc(service);
        mvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedVersion\":\"fixture-secret\"}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value((int) FAIL_CODE))
                .andExpect(jsonPath("$.msg").value("INVALID_CREDENTIAL"));
        when(service.list()).thenThrow(new IllegalArgumentException("fixture-invalid"))
                .thenThrow(new CredentialException("fixture-internal"));
        mvc.perform(get(BASE)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.msg").value("INVALID_CREDENTIAL"));
        mvc.perform(get(BASE)).andExpect(status().isInternalServerError())
                .andExpect(jsonPath("$.msg").value("CREDENTIAL_UNAVAILABLE"));
    }

    @Test
    void managesMaskedRevisionsAndRevocableGrantsOnAnEmptySchema() throws Exception {
        var source = PublicB200Schema.fresh("credential_controller");
        var sql = new JdbcTemplate(source);
        var transactions = new TransactionTemplate(new DataSourceTransactionManager(source));
        var service = new ManagedCredentialService(sql, transactions, new CredentialCipher());
        var mvc = mvc(service);
        try (var keys = mockStatic(AesUtil.class)) {
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data.items").isEmpty())
                    .andExpect(jsonPath("$.data.encryptionReady").value(false));
            mvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON).content(CREATE))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.msg").value("CREDENTIAL_ENCRYPTION_UNAVAILABLE"));
            keys.when(AesUtil::getDefaultSecretKey).thenReturn(UUID.randomUUID().toString().replace("-", ""));
            var first = data(mvc.perform(post(BASE).contentType(MediaType.APPLICATION_JSON).content(CREATE)));
            assertEquals(Set.of("id", "version", "reference", "name", "kind", "targetOrigin", "accountMask",
                    "revoked", "updatedAt", "bindings"), first.keySet());
            String id = first.get("id").getAsString();
            String reference = first.get("reference").getAsString();
            assertEquals("cred:" + id + "@1", reference);
            assertEquals("f***", first.get("accountMask").getAsString());
            assertEquals("operator", sql.queryForObject(
                    "select actor from hzb_managed_credential_audit", String.class));

            String revision = BASE + "/revisions/" + UriUtils.encode(reference, UTF_8);
            var grant = data(mvc.perform(post(URI.create(revision + "/targets"))
                    .contentType(MediaType.APPLICATION_JSON).content(TARGET)));
            assertEquals(Set.of("reference", "targetOrigin", "revoked"), grant.keySet());
            String binding = grant.get("reference").getAsString();
            assertEquals("https://example.test:443", grant.get("targetOrigin").getAsString());
            mvc.perform(get(BASE)).andExpect(status().isOk()).andExpect(jsonPath("$.data.encryptionReady").value(true))
                    .andExpect(jsonPath("$.data.items[0].bindings[0].reference").value(binding));

            String update = """
                    {"name":"Rotated","kind":"WEB_LOGIN","password":"fixture-rotated","expectedVersion":1}
                    """;
            mvc.perform(post(BASE + "/{id}/revisions", id).contentType(MediaType.APPLICATION_JSON).content(update))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.reference").value("cred:" + id + "@2"));
            mvc.perform(post(BASE + "/{id}/revoke", id).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"expectedVersion\":1}"))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.msg").value("CREDENTIAL_VERSION_CONFLICT"));
            mvc.perform(post(BASE + "/revisions/cred:{id}@2/targets/{binding}/revoke", id, binding)
                            .contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.msg").value("CREDENTIAL_BINDING_NOT_FOUND"));
            service.authorize(reference, binding, "https://example.test");
            mvc.perform(post(URI.create(revision + "/targets/" + UriUtils.encode(binding, UTF_8) + "/revoke"))
                            .contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.code").value(0));
            assertEquals("CREDENTIAL_BINDING_REVOKED", assertThrows(CredentialException.class,
                    () -> service.authorize(reference, binding, "https://example.test")).getMessage());
            service.authorize(reference, "", "https://login.test");
            mvc.perform(post(BASE + "/{id}/revoke", id).contentType(MediaType.APPLICATION_JSON)
                            .content("{\"expectedVersion\":2}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.code").value(0));
            mvc.perform(get(URI.create(revision))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.reference").value(reference))
                    .andExpect(jsonPath("$.data.revoked").value(true));
            assertEquals("CREDENTIAL_REVOKED", assertThrows(CredentialException.class,
                    () -> service.authorize(reference, "", "https://login.test")).getMessage());
            mvc.perform(get(BASE + "/revisions/cred:{id}@3", id)).andExpect(status().isNotFound())
                    .andExpect(jsonPath("$.msg").value("CREDENTIAL_NOT_FOUND"));
        }
    }

    private static JsonObject data(ResultActions result) throws Exception {
        String json = result.andExpect(status().isOk()).andExpect(jsonPath("$.code").value(0))
                .andReturn().getResponse().getContentAsString();
        return JsonParser.parseString(json).getAsJsonObject().getAsJsonObject("data");
    }
}
