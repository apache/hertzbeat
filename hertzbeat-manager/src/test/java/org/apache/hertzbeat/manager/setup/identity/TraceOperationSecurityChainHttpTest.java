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

package org.apache.hertzbeat.manager.setup.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.usthe.sureness.configuration.SurenessAutoConfiguration;
import com.usthe.sureness.configuration.SurenessProperties;
import com.usthe.sureness.matcher.PathTreeProvider;
import com.usthe.sureness.matcher.TreePathRoleMatcher;
import com.usthe.sureness.mgt.SurenessSecurityManager;
import com.usthe.sureness.processor.DefaultProcessorManager;
import com.usthe.sureness.processor.Processor;
import com.usthe.sureness.processor.ProcessorManager;
import com.usthe.sureness.provider.ducument.DocumentResourceAccess;
import com.usthe.sureness.subject.SubjectFactory;
import com.usthe.sureness.util.JsonWebTokenUtil;
import com.usthe.sureness.util.SurenessContextHolder;

import jakarta.servlet.Filter;
import jakarta.servlet.http.Cookie;

import org.apache.hertzbeat.alert.util.CryptoUtils;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityWorkspaceQueryGateway;
import org.apache.hertzbeat.manager.config.ApiTokenValidationConfiguration;
import org.apache.hertzbeat.manager.config.ApiTokenValidationFilter;
import org.apache.hertzbeat.manager.config.SurenessSpring7CompatibilityConfiguration;
import org.apache.hertzbeat.manager.config.SurenessSpring7ServletFilter;
import org.apache.hertzbeat.manager.dao.AuthTokenDao;
import org.apache.hertzbeat.manager.service.AccountService;
import org.apache.hertzbeat.manager.service.impl.AccountServiceImpl;
import org.apache.hertzbeat.manager.support.GlobalExceptionHandler;
import org.apache.hertzbeat.manager.ui.session.UiSessionCookieManager;
import org.apache.hertzbeat.manager.ui.session.UiSessionSecurityConfiguration;
import org.apache.hertzbeat.manager.ui.session.UiSessionService;
import org.apache.hertzbeat.observability.traces.controller.TraceOperationQueryController;
import org.apache.hertzbeat.observability.traces.service.EntityTraceQueryService;
import org.apache.hertzbeat.observability.traces.service.impl.EntityTraceQueryServiceImpl;
import org.apache.hertzbeat.warehouse.query.admission.ObservabilityQueryAdmissionService;
import org.apache.hertzbeat.warehouse.repository.TraceQueryRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Execution;
import org.junit.jupiter.api.parallel.ExecutionMode;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.mock.web.MockServletContext;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

import java.nio.file.Path;
import java.security.SecureRandom;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * Real Spring HTTP routing with production cookie, Sureness, JWT, workspace and admission
 * components.
 */
@Isolated("Mutates only test-JVM Sureness/JWT globals; never uses runtime service credentials")
@Execution(ExecutionMode.SAME_THREAD)
class TraceOperationSecurityChainHttpTest {
    private static final String USER = "synthetic-cookie-user";
    private static final String ACCESS_COOKIE = "hertzbeat_ui_access";
    private AnnotationConfigWebApplicationContext context;
    private MockMvc mvc;
    private SubjectFactory previousFactory;
    private ProcessorManager previousProcessors;
    private TreePathRoleMatcher previousMatcher;
    private Object previousKey;
    private Object previousDefaultFlag;
    private boolean snapshotCaptured;

    @BeforeEach
    void setUp() {
        // Snapshot opaque test-JVM references only; never encode, log or reuse the previous key.
        previousKey = ReflectionTestUtils.getField(JsonWebTokenUtil.class, "secretKey");
        previousDefaultFlag = ReflectionTestUtils.getField(JsonWebTokenUtil.class, "isUsedDefault");
        var manager = SurenessSecurityManager.getInstance();
        previousFactory = manager.getSubjectFactory();
        previousProcessors = manager.getProcessorManager();
        previousMatcher = manager.getPathRoleMatcher();
        snapshotCaptured = true;
        byte[] material = new byte[64];
        new SecureRandom().nextBytes(material);
        try {
            JsonWebTokenUtil.setDefaultSecretKey(Base64.getEncoder().encodeToString(material));
        } finally {
            Arrays.fill(material, (byte) 0);
        }
        context = new AnnotationConfigWebApplicationContext();
        context.setServletContext(new MockServletContext());
        context.register(TestConfiguration.class, SurenessAutoConfiguration.class);
        context.refresh();
        var registrations =
                context.getBeansOfType(FilterRegistrationBean.class).values().stream()
                        .sorted(Comparator.comparingInt(FilterRegistrationBean::getOrder))
                        .toList();
        assertThat(registrations).hasSize(2);
        assertThat(registrations.get(0).getFilterName())
                .isEqualTo("UiSessionCookieAuthenticationFilter");
        assertThat(registrations.get(1).getFilter())
                .isInstanceOf(SurenessSpring7ServletFilter.class);
        assertThat(context.getBean(ProcessorManager.class))
                .isSameAs(context.getBean("databaseIdentityProcessorManager"));
        assertThat(jwtProcessor()).isInstanceOf(VersionedJwtProcessor.class);
        mvc =
                MockMvcBuilders.webAppContextSetup(context)
                        .addFilters(
                                registrations.stream()
                                        .map(FilterRegistrationBean::getFilter)
                                        .toArray(Filter[]::new))
                        .build();
    }

    @AfterEach
    void tearDown() {
        if (!snapshotCaptured) {
            return;
        }
        try {
            if (context != null) {
                context.close();
            }
        } finally {
            var manager = SurenessSecurityManager.getInstance();
            manager.setSubjectFactory(previousFactory);
            manager.setProcessorManager(previousProcessors);
            manager.setPathRoleMatcher(previousMatcher);
            ReflectionTestUtils.setField(JsonWebTokenUtil.class, "secretKey", previousKey);
            ReflectionTestUtils.setField(
                    JsonWebTokenUtil.class, "isUsedDefault", previousDefaultFlag);
            SurenessContextHolder.clear();
            AuthTokenRequestContext.clear();
            assertThat(manager.getSubjectFactory()).isSameAs(previousFactory);
            assertThat(manager.getProcessorManager()).isSameAs(previousProcessors);
            assertThat(manager.getPathRoleMatcher()).isSameAs(previousMatcher);
            assertThat(ReflectionTestUtils.getField(JsonWebTokenUtil.class, "secretKey"))
                    .isSameAs(previousKey);
            assertThat(ReflectionTestUtils.getField(JsonWebTokenUtil.class, "isUsedDefault"))
                    .isEqualTo(previousDefaultFlag);
        }
    }

    private static final String BODY =
            """
            {"contract":"trace-operation-set/v1","requestId":"http-1","shape":"spans","population":"matched_spans",
             "window":{"start":1000,"end":2000,"endExclusive":true},"scope":{"attributeFilter":"span.name IN (\\\"B\\\")"},
             "operationSet":{"match":"include","values":["A"]},"options":{}}
            """;

    @Test
    void sameOriginCookieExecutesRealTypedServiceThroughProductionSecurity() throws Exception {
        mvc.perform(
                        post("/api/traces/query-v2")
                                .cookie(new Cookie(ACCESS_COOKIE, token(3600L)))
                                .header("Sec-Fetch-Site", "same-origin")
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.evidence.state").value("ready"))
                .andExpect(jsonPath("$.applied.effectiveScope.workspaceId").value("default"))
                .andExpect(jsonPath("$.evidence.data.totalElements").value(1))
                .andExpect(jsonPath("$.evidence.data.content[0].operationName").value("A"));
        assertContextsCleared();
    }

    @Test
    void readonlyManagedTokenPassesPreciseScopeMappingAndExecutes() throws Exception {
        String active = managedToken(3600L);
        mockActiveStorage(active);
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + active)
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isOk());
        verify(context.getBean(AccountService.class))
                .checkTokenStatus(active, AuthTokenScopes.READONLY_QUERY, "default");
        assertContextsCleared();
    }

    @Test
    void anonymousExpiredAndRevokedCredentialsStopBeforeRepository() throws Exception {
        mvc.perform(post("/api/traces/query-v2").contentType("application/json").content(BODY))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + token(-60L))
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + managedToken(3600L))
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isUnauthorized());
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
    }

    @Test
    void crossSiteCookieAndWorkspaceOverrideAreRejectedBeforeRepository() throws Exception {
        mvc.perform(
                        post("/api/traces/query-v2")
                                .cookie(new Cookie(ACCESS_COOKIE, token(3600L)))
                                .header("Sec-Fetch-Site", "cross-site")
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isForbidden());
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + token(3600L))
                                .header(AuthTokenScopes.WORKSPACE_ID_HEADER, "foreign")
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isForbidden());
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
    }

    @Test
    void sourceParameterIsStrictAndSelfCannotFallBackToExternal() throws Exception {
        for (String source : List.of("invalid", "self&source=external")) {
            mvc.perform(post("/api/traces/query-v2?source=" + source)
                            .header("Authorization", "Bearer " + token(3600L))
                            .contentType("application/json").content(BODY))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/traces/query-v2?source=self")
                        .header("Authorization", "Bearer " + token(3600L))
                        .contentType("application/json").content(BODY))
                .andExpect(status().isForbidden());
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
        mvc.perform(post("/api/traces/query-v2?source=external")
                        .header("Authorization", "Bearer " + token(3600L))
                        .contentType("application/json").content(BODY))
                .andExpect(status().isOk());
        assertContextsCleared();
    }

    @Test
    void strictAdmissionRejectsBadBodyAndIgnoredQueryParameters() throws Exception {
        for (String body :
                List.of(
                        BODY.replace("\"options\":{}", "\"options\":{\"pageSize\":\"twenty\"}"),
                        BODY.replace("\"scope\":{", "\"scope\":{\"workspaceId\":\"foreign\","),
                        BODY.replace(
                                "\"scope\":{", "\"scope\":{\"entityType\":\"service/invalid\","),
                        BODY.replace("\"start\":1000", "\"start\":1000,\"start\":1001"),
                        " ".repeat(65537))) {
            mvc.perform(
                            post("/api/traces/query-v2")
                                    .header("Authorization", "Bearer " + token(3600L))
                                    .contentType("application/json")
                                    .content(body))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + token(3600L))
                                .header("X-HertzBeat-Span-Display", "true")
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isBadRequest());
        mvc.perform(
                        post("/api/traces/query-v2?unknown=ignored")
                                .header("Authorization", "Bearer " + token(3600L))
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
    }

    @Test
    void admissionCapacityRemainsEnforcedAndReleasesAfterRejection() throws Exception {
        context.getBean(ObservabilityQueryAdmissionService.class)
                .execute(
                        "traces",
                        () -> {
                            try {
                                mvc.perform(
                                                post("/api/traces/query-v2")
                                                        .header(
                                                                "Authorization",
                                                                "Bearer " + token(3600L))
                                                        .contentType("application/json")
                                                        .content(BODY))
                                        .andExpect(status().isTooManyRequests());
                                return null;
                            } catch (Exception failure) {
                                throw new AssertionError(failure);
                            }
                        });
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + token(3600L))
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isOk());
        assertContextsCleared();
    }

    @Test
    void guestAndUnsupportedRolesAreDeniedBeforeReading() throws Exception {
        when(context.getBean(DatabaseAccountRepository.class).findByUsername(USER))
                .thenReturn(
                        Optional.of(
                                DatabaseAccount.ordinary(USER, "unused-fixture-hash", "guest")));
        String guest =
                JsonWebTokenUtil.issueJwt(
                        USER,
                        3600L,
                        List.of("guest"),
                        new HashMap<>(
                                Map.of(
                                        AuthTokenScopes.CLAIM_TOKEN_SCOPE,
                                        AuthTokenScopes.UI_SESSION,
                                        AuthTokenScopes.CLAIM_WORKSPACE_ID,
                                        "default",
                                        "credentialVersion",
                                        1L)));
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + guest)
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isForbidden());
        String unsupported =
                JsonWebTokenUtil.issueJwt(
                        USER,
                        3600L,
                        List.of("outsider"),
                        new HashMap<>(
                                Map.of(
                                        AuthTokenScopes.CLAIM_TOKEN_SCOPE,
                                        AuthTokenScopes.UI_SESSION,
                                        AuthTokenScopes.CLAIM_WORKSPACE_ID,
                                        "default",
                                        "credentialVersion",
                                        1L)));
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + unsupported)
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isForbidden());
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
    }

    @Test
    void staleManagedAdminIsRejectedByTheCurrentAccountBeforeReading() throws Exception {
        when(context.getBean(DatabaseAccountRepository.class).findByUsername(USER))
                .thenReturn(
                        Optional.of(
                                DatabaseAccount.ordinary(USER, "unused-fixture-hash", "guest")));
        String staleManaged = managedToken(3600L);
        mockActiveStorage(staleManaged);
        mvc.perform(
                        post("/api/traces/query-v2")
                                .header("Authorization", "Bearer " + staleManaged)
                                .contentType("application/json")
                                .content(BODY))
                .andExpect(status().isUnauthorized());
        verify(context.getBean(AccountService.class))
                .checkTokenStatus(staleManaged, AuthTokenScopes.READONLY_QUERY, "default");
        verify(context.getBean(AccountService.class)).checkManagedTokenAccess(USER, List.of("admin"), 1L);
        verify(context.getBean(AccountService.class), never()).touchTokenLastUsedTime(staleManaged);
        verifyNoInteractions(context.getBean(TraceQueryRepository.class));
        assertContextsCleared();
    }

    private void mockActiveStorage(String token) {
        when(context.getBean(AuthTokenDao.class)
                        .existsByTokenHashAndStatusAndTokenScopeInAndWorkspaceId(
                                CryptoUtils.sha256Hex(token),
                                (byte) 0,
                                AuthTokenScopes.allowedTokenScopesFor(
                                        AuthTokenScopes.READONLY_QUERY),
                                "default"))
                .thenReturn(true);
    }

    private String managedToken(long lifetime) {
        return managedToken(lifetime, AuthTokenScopes.DEFAULT_WORKSPACE_ID);
    }

    private String managedToken(long lifetime, String workspace) {
        return JsonWebTokenUtil.issueJwt(
                USER,
                lifetime,
                List.of("admin"),
                new HashMap<>(
                        Map.of(
                                "managed",
                                true,
                                AuthTokenScopes.CLAIM_TOKEN_SCOPE,
                                AuthTokenScopes.READONLY_QUERY,
                                AuthTokenScopes.CLAIM_WORKSPACE_ID,
                                workspace,
                                "credentialVersion",
                                1L)));
    }

    private String token(long lifetime) {
        return JsonWebTokenUtil.issueJwt(
                USER,
                lifetime,
                List.of("admin"),
                new HashMap<>(
                        Map.of(
                                AuthTokenScopes.CLAIM_TOKEN_SCOPE,
                                AuthTokenScopes.UI_SESSION,
                                AuthTokenScopes.CLAIM_WORKSPACE_ID,
                                AuthTokenScopes.DEFAULT_WORKSPACE_ID,
                                "credentialVersion",
                                1L)));
    }

    @SuppressWarnings("unchecked")
    private VersionedJwtProcessor jwtProcessor() {
        var processors =
                (List<Processor>)
                        ReflectionTestUtils.getField(
                                context.getBean(ProcessorManager.class), "processorList");
        return processors.stream()
                .filter(VersionedJwtProcessor.class::isInstance)
                .map(VersionedJwtProcessor.class::cast)
                .findFirst()
                .orElseThrow();
    }

    private void assertContextsCleared() {
        assertThat(SurenessContextHolder.getBindSubject()).isNull();
        assertThat(AuthTokenRequestContext.currentAuthenticatedWorkspaceId()).isNull();
        assertThat(AuthTokenRequestContext.currentWorkspaceId()).isNull();
        assertThat(AuthTokenRequestContext.currentCollectorId()).isNull();
    }

    @Configuration(proxyBeanMethods = false)
    @EnableWebMvc
    @Import({
        DatabaseIdentityProcessorConfiguration.class,
        SurenessSpring7CompatibilityConfiguration.class,
        UiSessionSecurityConfiguration.class,
        ApiTokenValidationConfiguration.class
    })
    static class TestConfiguration {
        @Bean
        org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties selfTelemetryProperties() {
            return new org.apache.hertzbeat.common.observability.gateway.SelfTelemetryProperties();
        }

        @Bean
        SurenessProperties properties() {
            var properties = new SurenessProperties();
            properties.setContainer(SurenessProperties.ContainerType.Jakarta_Servlet);
            properties.setAuths(
                    new SurenessProperties.AuthType[] {SurenessProperties.AuthType.JWT});
            return properties;
        }

        @Bean
        static BeanPostProcessor observeProductionJwtProcessor() {
            return new BeanPostProcessor() {
                @Override
                @SuppressWarnings("unchecked")
                public Object postProcessAfterInitialization(Object bean, String name) {
                    if ("databaseIdentityProcessorManager".equals(name)
                            && bean instanceof DefaultProcessorManager) {
                        var processors =
                                (List<Processor>)
                                        ReflectionTestUtils.getField(bean, "processorList");
                        ReflectionTestUtils.setField(
                                bean,
                                "processorList",
                                processors.stream()
                                        .map(
                                                processor ->
                                                        processor instanceof VersionedJwtProcessor
                                                                ? spy(processor)
                                                                : processor)
                                        .toList());
                    }
                    return bean;
                }
            };
        }

        @Bean
        PathTreeProvider policy() throws java.io.IOException {
            var policy =
                    DocumentResourceAccess.loadConfig(
                            Path.of(
                                            "..",
                                            "hertzbeat-startup",
                                            "src",
                                            "main",
                                            "resources",
                                            "sureness.yml")
                                    .toAbsolutePath()
                                    .toString());
            return new PathTreeProvider() {
                public Set<String> providePathData() {
                    return Set.copyOf(policy.getResourceRole());
                }

                public Set<String> provideExcludedResource() {
                    return Set.copyOf(policy.getExcludedResource());
                }
            };
        }

        @Bean
        DatabaseAccountRepository repository() {
            var repository = mock(DatabaseAccountRepository.class);
            when(repository.findByUsername(USER))
                    .thenReturn(
                            Optional.of(
                                    DatabaseAccount.ordinary(USER, "unused-fixture-hash", "admin")));
            return repository;
        }

        @Bean
        DatabaseFirstAccountProvider accounts(DatabaseAccountRepository repository) {
            return new DatabaseFirstAccountProvider(repository, mock(LegacyAccountSource.class));
        }

        @Bean
        AccountCredentialVerifier verifier() {
            return new AccountCredentialVerifier(new IdentityPasswordPolicy());
        }

        @Bean
        AccountService accountService(
                DatabaseFirstAccountProvider accounts,
                AuthTokenDao tokens,
                AccountCredentialVerifier verifier) {
            return spy(new AccountServiceImpl(accounts, tokens, verifier));
        }

        @Bean
        AuthTokenDao tokenStorage() {
            return mock(AuthTokenDao.class);
        }

        @Bean
        UiSessionService sessions(AccountService service) {
            return spy(new UiSessionService(service));
        }

        @Bean
        UiSessionCookieManager cookies() {
            return new UiSessionCookieManager();
        }

        @Bean
        ApiTokenValidationFilter tokenValidation(AccountService service) {
            return spy(new ApiTokenValidationFilter(service));
        }

        @Bean
        TraceQueryRepository traces() {
            return mock(
                    TraceQueryRepository.class,
                    invocation -> {
                        if (invocation.getMethod().getName().startsWith("queryRecentTraceRows")) {
                            return List.of(
                                    Map.of(
                                            "trace_id",
                                            "trace-one",
                                            "span_id",
                                            "span-one",
                                            "span_name",
                                            "A",
                                            "service_name",
                                            "checkout",
                                            "timestamp",
                                            java.sql.Timestamp.from(
                                                    java.time.Instant.ofEpochMilli(1500)),
                                            "duration_nano",
                                            100L,
                                            "span_status_code",
                                            "OK",
                                            "span_attributes.span.name",
                                            "B"));
                        }
                        throw new AssertionError(
                                "Unexpected repository call " + invocation.getMethod().getName());
                    });
        }

        @Bean
        ObservabilityWorkspaceQueryGateway gateway() {
            return mock(ObservabilityWorkspaceQueryGateway.class);
        }

        @Bean
        EntityTraceQueryService traceService(
                TraceQueryRepository traces, ObservabilityWorkspaceQueryGateway gateway) {
            return new EntityTraceQueryServiceImpl(traces, gateway);
        }

        @Bean
        ObservabilityQueryAdmissionService admission() {
            return new ObservabilityQueryAdmissionService(1, 1, 1, 1, 1, Duration.ofMillis(20));
        }

        @Bean
        TraceOperationQueryController controller(
                EntityTraceQueryService service, ObservabilityQueryAdmissionService admission) {
            return new TraceOperationQueryController(service, admission);
        }

        @Bean
        GlobalExceptionHandler errors() {
            return new GlobalExceptionHandler();
        }
    }
}
