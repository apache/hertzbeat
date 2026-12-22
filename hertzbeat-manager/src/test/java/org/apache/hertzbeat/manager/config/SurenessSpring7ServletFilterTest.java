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

package org.apache.hertzbeat.manager.config;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNoException;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.usthe.sureness.mgt.SecurityManager;
import com.usthe.sureness.processor.exception.DisabledAccountException;
import com.usthe.sureness.processor.exception.ExcessiveAttemptsException;
import com.usthe.sureness.processor.exception.ExpiredCredentialsException;
import com.usthe.sureness.processor.exception.IncorrectCredentialsException;
import com.usthe.sureness.processor.exception.NeedDigestInfoException;
import com.usthe.sureness.processor.exception.UnauthorizedException;
import com.usthe.sureness.processor.exception.UnknownAccountException;
import com.usthe.sureness.provider.DefaultAccount;
import com.usthe.sureness.provider.SurenessAccountProvider;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.subject.support.SinglePrincipalMap;
import com.usthe.sureness.subject.support.SurenessSubjectSum;
import com.usthe.sureness.util.SurenessContextHolder;
import jakarta.servlet.FilterChain;
import java.util.List;
import java.util.stream.Stream;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityAccessTokenGateway;
import org.apache.hertzbeat.manager.setup.identity.VersionedAccount;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class SurenessSpring7ServletFilterTest {

    private static final String SECRET_SENTINEL = "secret-token-sentinel";
    private static final String INVALID_CREDENTIALS_BODY =
            "Username or password is incorrect or token expired";
    private static final String DISABLED_ACCOUNT_BODY = "Account is disabled";
    private static final String UNAUTHORIZED_BODY = "This account has no permission to access this resource";

    private final SecurityManager securityManager = mock(SecurityManager.class);
    private final SurenessAccountProvider accounts = mock(SurenessAccountProvider.class);
    private final SurenessSpring7ServletFilter filter =
            new SurenessSpring7ServletFilter(securityManager, accounts);

    @AfterEach
    void clearSubject() {
        SurenessContextHolder.clear();
    }

    @ParameterizedTest
    @MethodSource("invalidCredentials")
    void invalidCredentialsReturnSafeLegacyUnauthorizedResponse(RuntimeException exception) {
        assertErrorResponse(exception, HttpStatus.UNAUTHORIZED, INVALID_CREDENTIALS_BODY);
    }

    private static Stream<Arguments> invalidCredentials() {
        return Stream.of(
                Arguments.of(new IncorrectCredentialsException("incorrect")),
                Arguments.of(new ExpiredCredentialsException("expired")),
                Arguments.of(new UnknownAccountException("unknown")));
    }

    @ParameterizedTest
    @MethodSource("unavailableAccounts")
    void unavailableAccountsReturnSafeLegacyUnauthorizedResponse(RuntimeException exception) {
        assertErrorResponse(exception, HttpStatus.UNAUTHORIZED, DISABLED_ACCOUNT_BODY);
    }

    private static Stream<Arguments> unavailableAccounts() {
        return Stream.of(
                Arguments.of(new DisabledAccountException("disabled")),
                Arguments.of(new ExcessiveAttemptsException("excessive")));
    }

    @Test
    void digestChallengeReturnsEmptyUnauthorizedResponseWithAuthenticateHeader() throws Exception {
        when(securityManager.checkIn(any()))
                .thenThrow(new NeedDigestInfoException("challenge required", "Digest realm=\"hertzbeat\""));
        MockHttpServletResponse response = new MockHttpServletResponse();
        FilterChain chain = mock(FilterChain.class);

        filter.doFilter(new MockHttpServletRequest(), response, chain);

        assertThat(response.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED.value());
        assertThat(response.getHeader(HttpHeaders.WWW_AUTHENTICATE)).isEqualTo("Digest realm=\"hertzbeat\"");
        assertThat(response.getContentAsByteArray()).isEmpty();
        verifyNoInteractions(chain);
    }

    @Test
    void unauthorizedRoleReturnsSafeLegacyForbiddenResponse() {
        assertErrorResponse(new UnauthorizedException("forbidden"), HttpStatus.FORBIDDEN, UNAUTHORIZED_BODY);
    }

    @Test
    void unexpectedRuntimeFailureReturnsEmptyInternalServerError() {
        assertErrorResponse(new IllegalStateException("unexpected"), HttpStatus.INTERNAL_SERVER_ERROR, "");
    }

    @ParameterizedTest
    @MethodSource("authenticationFailures")
    void authenticationFailureClearsPreviouslyBoundSubject(RuntimeException exception) throws Exception {
        SurenessContextHolder.bindSubject(mock(SubjectSum.class));
        when(securityManager.checkIn(any())).thenThrow(exception);

        filter.doFilter(new MockHttpServletRequest(), new MockHttpServletResponse(), mock(FilterChain.class));

        assertThat(SurenessContextHolder.getBindSubject()).isNull();
    }

    private static Stream<Arguments> authenticationFailures() {
        return Stream.of(
                Arguments.of(new IncorrectCredentialsException("invalid")),
                Arguments.of(new DisabledAccountException("disabled")),
                Arguments.of(new NeedDigestInfoException("digest", "Digest realm=\"hertzbeat\"")),
                Arguments.of(new UnauthorizedException("forbidden")),
                Arguments.of(new IllegalStateException("unexpected")));
    }

    @Test
    void authenticationFailureLogsAndBodiesNeverExposeExceptionSecrets() throws Exception {
        Logger logger = (Logger) LoggerFactory.getLogger(SurenessSpring7ServletFilter.class);
        Level previousLevel = logger.getLevel();
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);
        logger.setLevel(Level.DEBUG);
        try {
            when(securityManager.checkIn(any()))
                    .thenThrow(new IncorrectCredentialsException(SECRET_SENTINEL))
                    .thenThrow(new IllegalStateException(SECRET_SENTINEL));

            MockHttpServletResponse invalidCredentials = filterOnce();
            MockHttpServletResponse runtimeFailure = filterOnce();

            assertThat(invalidCredentials.getContentAsString())
                    .isEqualTo(INVALID_CREDENTIALS_BODY)
                    .doesNotContain(SECRET_SENTINEL);
            assertThat(runtimeFailure.getContentAsString()).doesNotContain(SECRET_SENTINEL);
            assertThat(renderedLogEvents(appender.list)).doesNotContain(SECRET_SENTINEL);
        } finally {
            logger.detachAppender(appender);
            logger.setLevel(previousLevel);
            appender.stop();
        }
    }

    @Test
    void successfulRequestExposesSubjectToChainAndClearsItAfterward() throws Exception {
        SubjectSum subject = mock(SubjectSum.class);
        when(securityManager.checkIn(any())).thenReturn(subject);
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(new MockHttpServletRequest(), response,
                (request, servletResponse) -> assertThat(SurenessContextHolder.getBindSubject()).isSameAs(subject));

        assertThat(SurenessContextHolder.getBindSubject()).isNull();
    }

    @Test
    void websocketUpgradeRetainsSubjectContext() throws Exception {
        SubjectSum subject = mock(SubjectSum.class);
        when(securityManager.checkIn(any())).thenReturn(subject);
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(new MockHttpServletRequest(), response, (request, servletResponse) -> {
            MockHttpServletResponse httpResponse = (MockHttpServletResponse) servletResponse;
            httpResponse.setStatus(HttpStatus.SWITCHING_PROTOCOLS.value());
            httpResponse.setHeader(HttpHeaders.UPGRADE, "websocket");
        });

        assertThat(SurenessContextHolder.getBindSubject()).isSameAs(subject);
    }

    @Test
    void managementRequiresTheClaimedAndCurrentEnabledAdministrator() throws Exception {
        SubjectSum ordinary = mock(SubjectSum.class);
        when(ordinary.getPrincipal()).thenReturn("owner");
        when(ordinary.getRoles()).thenReturn(List.of("user"));
        SubjectSum admin = mock(SubjectSum.class);
        when(admin.getPrincipal()).thenReturn("owner");
        when(admin.getRoles()).thenReturn(List.of("admin"));
        when(securityManager.checkIn(any())).thenReturn(null, ordinary, admin, admin);
        DefaultAccount ordinaryAccount = DefaultAccount.builder("owner").setOwnRoles(List.of("user")).build();
        DefaultAccount adminAccount = DefaultAccount.builder("owner").setOwnRoles(List.of("admin")).build();
        when(accounts.loadAccount("owner")).thenReturn(ordinaryAccount, adminAccount);
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/monitor");
        FilterChain chain = mock(FilterChain.class);

        MockHttpServletResponse anonymous = new MockHttpServletResponse();
        filter.doFilter(request, anonymous, chain);
        assertThat(anonymous.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED.value());

        MockHttpServletResponse nonAdmin = new MockHttpServletResponse();
        filter.doFilter(request, nonAdmin, chain);
        assertThat(nonAdmin.getStatus()).isEqualTo(HttpStatus.FORBIDDEN.value());

        MockHttpServletResponse staleRole = new MockHttpServletResponse();
        filter.doFilter(request, staleRole, chain);
        assertThat(staleRole.getStatus()).isEqualTo(HttpStatus.FORBIDDEN.value());

        MockHttpServletResponse currentAdmin = new MockHttpServletResponse();
        filter.doFilter(request, currentAdmin, chain);
        verify(chain).doFilter(request, currentAdmin);
    }

    @Test
    void managementRejectsOutdatedUnscopedSessionsAndAcceptsCurrentGeneration() throws Exception {
        VersionedAccount account = mock(VersionedAccount.class);
        when(account.getOwnRoles()).thenReturn(List.of("admin"));
        when(account.credentialVersion()).thenReturn(2L);
        when(accounts.loadAccount("owner")).thenReturn(account);
        SinglePrincipalMap claims = new SinglePrincipalMap();
        claims.setPrincipal("sub", "owner");
        SubjectSum subject = new SurenessSubjectSum.Builder().setPrincipal("owner")
                .setRoles(List.of("admin")).setPrincipalMap(claims).build();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/monitor");
        when(securityManager.checkIn(request)).thenReturn(subject);
        FilterChain chain = mock(FilterChain.class);

        MockHttpServletResponse missing = new MockHttpServletResponse();
        filter.doFilter(request, missing, chain);
        assertThat(missing.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED.value());

        claims.setPrincipal(ObservabilityAccessTokenGateway.CLAIM_CREDENTIAL_VERSION, 1);
        MockHttpServletResponse outdated = new MockHttpServletResponse();
        filter.doFilter(request, outdated, chain);
        assertThat(outdated.getStatus()).isEqualTo(HttpStatus.UNAUTHORIZED.value());

        claims.setPrincipal(ObservabilityAccessTokenGateway.CLAIM_CREDENTIAL_VERSION, 2);
        MockHttpServletResponse current = new MockHttpServletResponse();
        filter.doFilter(request, current, chain);
        verify(chain).doFilter(request, current);
    }

    @Test
    void publicAndMachineWritesRetainTheirOwnBoundaries() {
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("GET", "/api/setup/status"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("GET", "/api/ui/session"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("GET", "/api/status/page/public/component/42"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/account/auth/form"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/otlp/v1/metrics"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/logs/otlp/v1/logs"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/logs/ingest/otlp"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/push/prometheus/api/v1/write"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/alerts/report"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/v2/alerts"))).isFalse();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("GET", "/api/monitor"))).isTrue();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("POST", "/api/account/token/generate"))).isTrue();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("PUT", "/api/otlp/v1/metrics"))).isTrue();
        assertThat(ManagementRoutes.requiresAdministrator(
                new MockHttpServletRequest("GET", "/h2-console"))).isTrue();
    }

    @Test
    void onlyRegisteredIntakeWritesAreOutsideTheManagementBoundary() {
        for (String route : List.of("/api/otlp/v1/logs", "/api/otlp/v1/traces", "/api/alerts/report/source",
                "/api/logs/ingest/OTLP", "/api/logs/ingest/OtLp")) {
            assertThat(ManagementRoutes.requiresAdministrator(new MockHttpServletRequest("POST", route))).as(route).isFalse();
        }
        for (String route : List.of("/api/otlp/config", "/api/logs/otlp/v1/settings", "/api/logs/ingest/vector", "/api/logs/ingest/source/edit",
                "/api/logs/ingest/OTLP/edit", "/api/logs/INGEST/OTLP", "/api/logs/ingest/otlpx", "/api/alerts/report/source/edit")) {
            assertThat(ManagementRoutes.requiresAdministrator(new MockHttpServletRequest("POST", route))).as(route).isTrue();
        }
    }

    @Test
    void managedAdministratorTokenCannotAccessTheDatabaseConsole() throws Exception {
        DefaultAccount account = DefaultAccount.builder("owner").setOwnRoles(List.of("admin")).build();
        when(accounts.loadAccount("owner")).thenReturn(account);
        SinglePrincipalMap claims = new SinglePrincipalMap();
        claims.setPrincipal(ObservabilityAccessTokenGateway.CLAIM_MANAGED, true);
        SubjectSum subject = new SurenessSubjectSum.Builder().setPrincipal("owner")
                .setRoles(List.of("admin")).setPrincipalMap(claims).build();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/h2-console");
        when(securityManager.checkIn(request)).thenReturn(subject);
        FilterChain chain = mock(FilterChain.class);
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, chain);

        assertThat(response.getStatus()).isEqualTo(HttpStatus.FORBIDDEN.value());
        verifyNoInteractions(chain);
    }

    private void assertErrorResponse(RuntimeException exception, HttpStatus status, String expectedBody) {
        assertThatNoException().isThrownBy(() -> {
            when(securityManager.checkIn(any())).thenThrow(exception);
            MockHttpServletResponse response = new MockHttpServletResponse();
            FilterChain chain = mock(FilterChain.class);

            filter.doFilter(new MockHttpServletRequest(), response, chain);

            assertThat(response.getStatus()).isEqualTo(status.value());
            assertThat(response.getContentAsString()).isEqualTo(expectedBody);
            verifyNoInteractions(chain);
        });
    }

    private MockHttpServletResponse filterOnce() throws Exception {
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest(), response, mock(FilterChain.class));
        return response;
    }

    private static String renderedLogEvents(List<ILoggingEvent> events) {
        return events.stream()
                .map(event -> event.getFormattedMessage() + " "
                        + (event.getThrowableProxy() == null ? "" : event.getThrowableProxy().getMessage()))
                .reduce("", (left, right) -> left + "\n" + right);
    }
}
