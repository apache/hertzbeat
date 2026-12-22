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

package org.apache.hertzbeat.manager.service;

import com.usthe.sureness.provider.DefaultAccount;
import com.usthe.sureness.provider.SurenessAccount;
import com.usthe.sureness.provider.SurenessAccountProvider;
import com.usthe.sureness.subject.SubjectSum;
import com.usthe.sureness.util.JsonWebTokenUtil;
import com.usthe.sureness.util.Md5Util;
import com.usthe.sureness.util.SurenessContextHolder;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.MalformedJwtException;
import org.apache.hertzbeat.common.entity.manager.AuthToken;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenRequestContext;
import org.apache.hertzbeat.common.observability.gateway.AuthTokenScopes;
import org.apache.hertzbeat.common.observability.gateway.ObservabilityAccessTokenGateway;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.apache.hertzbeat.manager.dao.AuthTokenDao;
import org.apache.hertzbeat.manager.pojo.dto.LoginDto;
import org.apache.hertzbeat.manager.pojo.dto.RefreshTokenResponse;
import org.apache.hertzbeat.manager.service.impl.AccountServiceImpl;
import org.apache.hertzbeat.manager.setup.identity.AccountCredentialVerifier;
import org.junit.jupiter.api.Assertions;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.transaction.annotation.Transactional;

import javax.naming.AuthenticationException;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertAll;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * test case for {@link AccountServiceImpl}
 */

class AccountServiceTest {

    private AccountServiceImpl accountService;

    private SurenessAccountProvider accountProvider;

    private AuthTokenDao authTokenDao;

    private final String identifier = "admin";
    private final String password = "hertzbeat";
    private final String salt = "salt1";
    private final List<String> roles = List.of("admin");

    private final String jwt = """
              CyaFv0bwq2Eik0jdrKUtsA6bx3sDJeFV643R
              LnfKefTjsIfJLBa2YkhEqEGtcHDTNe4CU6+9
              8tVt4bisXQ13rbN0oxhUZR73M6EByXIO+SV5
              dKhaX0csgOCTlCxq20yhmUea6H6JIpSE2Rwp
            """;

    @BeforeEach
    void setUp() {

        accountProvider = mock(SurenessAccountProvider.class);
        authTokenDao = mock(AuthTokenDao.class);
        accountService = new AccountServiceImpl(accountProvider, authTokenDao,
                new AccountCredentialVerifier(new org.apache.hertzbeat.manager.setup.identity.IdentityPasswordPolicy()));

        JsonWebTokenUtil.setDefaultSecretKey(jwt);
    }

    @Test
    void testAuthGetTokenWithValidAccount() throws AuthenticationException {

        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        LoginDto loginDto = LoginDto.builder()
                .credential(password)
                .identifier(identifier)
                .build();

        when(accountProvider.loadAccount(identifier)).thenReturn(account);

        Map<String, String> response = accountService.authGetToken(loginDto);

        assertNotNull(response);
        assertNotNull(response.get("token"));
        assertNotNull(response.get("refreshToken"));
        assertNotNull(response.get("role"));
        assertEquals(JsonUtil.toJson(roles), response.get("role"));
        Claims accessClaims = JsonWebTokenUtil.parseJwt(response.get("token"));
        assertEquals(AuthTokenScopes.UI_SESSION, accessClaims.get(AuthTokenScopes.CLAIM_TOKEN_SCOPE, String.class));
        assertEquals(AuthTokenScopes.DEFAULT_WORKSPACE_ID, accessClaims.get(AuthTokenScopes.CLAIM_WORKSPACE_ID, String.class));

    }

    @Test
    void testAuthGetTokenRejectsAnAuthenticatedNonAdministrator() {
        SurenessAccount account = DefaultAccount.builder("user1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(List.of("user"))
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        LoginDto login = LoginDto.builder().identifier("user1").credential(password).build();
        when(accountProvider.loadAccount("user1")).thenReturn(account);

        Assertions.assertThrows(
                AuthenticationException.class,
                () -> accountService.authGetToken(login));
    }

    @Test
    void testAuthGetTokenWithInvalidAccount() {

        String identifier = "user1";
        String password = "wrongPassword";
        LoginDto loginDto = LoginDto.builder()
                .credential(password)
                .identifier(identifier)
                .build();

        when(accountProvider.loadAccount(identifier)).thenReturn(null);

        Assertions.assertThrows(
                AuthenticationException.class,
                () -> accountService.authGetToken(loginDto)
        );
    }

    @Test
    void testRefreshTokenWithValidToken() throws Exception {

        String userId = "admin";
        String refreshToken = JsonWebTokenUtil.issueJwt(userId, 3600L, Collections.singletonMap("refresh", true));

        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(userId)).thenReturn(account);

        RefreshTokenResponse response = accountService.refreshToken(refreshToken);

        assertNotNull(response);
        assertNotNull(response.getToken());
        assertNotNull(response.getRefreshToken());
        Claims accessClaims = JsonWebTokenUtil.parseJwt(response.getToken());
        Claims refreshClaims = JsonWebTokenUtil.parseJwt(response.getRefreshToken());
        assertNull(accessClaims.get("refresh", Boolean.class));
        assertEquals(AuthTokenScopes.UI_SESSION, accessClaims.get(AuthTokenScopes.CLAIM_TOKEN_SCOPE, String.class));
        assertEquals(AuthTokenScopes.DEFAULT_WORKSPACE_ID, accessClaims.get(AuthTokenScopes.CLAIM_WORKSPACE_ID, String.class));
        assertEquals(Boolean.TRUE, refreshClaims.get("refresh", Boolean.class));
    }

    @Test
    void testRefreshTokenRejectsAccessToken() {
        String userId = "admin";
        String accessToken = JsonWebTokenUtil.issueJwt(userId, 3600L, roles);

        Assertions.assertThrows(
                AuthenticationException.class,
                () -> accountService.refreshToken(accessToken)
        );
    }

    @Test
    void testRefreshTokenRejectsDisabledAccount() {
        String userId = "admin";
        String refreshToken = JsonWebTokenUtil.issueJwt(userId, 3600L, Collections.singletonMap("refresh", true));
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.TRUE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(userId)).thenReturn(account);

        Assertions.assertThrows(
                AuthenticationException.class,
                () -> accountService.refreshToken(refreshToken)
        );
    }

    @Test
    void testRefreshTokenRejectsCurrentNonAdministrator() {
        String userId = "operator";
        String refreshToken = JsonWebTokenUtil.issueJwt(userId, 3600L, Collections.singletonMap("refresh", true));
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(List.of("user"))
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(userId)).thenReturn(account);

        Assertions.assertThrows(
                AuthenticationException.class,
                () -> accountService.refreshToken(refreshToken)
        );
    }

    @Test
    void testGenerateTokenCannotRefresh() throws Exception {
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mock(SubjectSum.class);
        when(subjectSum.getPrincipal()).thenReturn(identifier);
        when(subjectSum.hasRole("admin")).thenReturn(true);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken(null, null);

            assertNull(JsonWebTokenUtil.parseJwt(token).get("refresh", Boolean.class));
            Assertions.assertThrows(
                    AuthenticationException.class,
                    () -> accountService.refreshToken(token)
            );
        }
    }

    @Test
    void testGenerateTokenRejectsDisabledAccount() {
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.TRUE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        SubjectSum subjectSum = mock(SubjectSum.class);
        when(subjectSum.getPrincipal()).thenReturn(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(
                    AuthenticationException.class,
                    () -> accountService.generateToken(null, null)
            );
        }
    }

    @Test
    void testGenerateTokenRejectsNonAdministratorSubject() {
        when(accountProvider.loadAccount(identifier)).thenReturn(buildActiveAccount());
        SubjectSum subjectSum = mockUserSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(
                    AuthenticationException.class,
                    () -> accountService.generateToken(null, null));
        }

        verify(authTokenDao, never()).save(any(AuthToken.class));
    }

    @Test
    void testRefreshTokenWithInvalidToken() {

        String refreshToken = "invalidToken";

        Assertions.assertThrows(
                MalformedJwtException.class,
                () -> accountService.refreshToken(refreshToken)
        );
    }

    // ==================== Token Management Tests ====================

    @Test
    void testGenerateTokenPersistsToDb() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken("My Token", null);

            assertNotNull(token);
            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            AuthToken saved = captor.getValue();
            assertEquals("My Token", saved.getName());
            assertNotNull(saved.getTokenHash());
            assertNotNull(saved.getTokenMask());
            assertEquals((byte) 0, saved.getStatus());
            assertEquals(identifier, saved.getCreator());
            assertEquals(AuthTokenScopes.API_ADMIN, saved.getTokenScope());
            assertNull(saved.getExpireTime());
        }
    }

    @Test
    void testGenerateTokenPersistsRequestedScope() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken("OTLP ingest", null, AuthTokenScopes.OTLP_INGEST);

            Claims claims = JsonWebTokenUtil.parseJwt(token);
            assertEquals(AuthTokenScopes.OTLP_INGEST, claims.get(AuthTokenScopes.CLAIM_TOKEN_SCOPE, String.class));
            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            assertEquals(AuthTokenScopes.OTLP_INGEST, captor.getValue().getTokenScope());
        }
    }

    @Test
    void issuedCredentialsInheritTheAuthenticatedWorkspace() throws Exception {
        when(accountProvider.loadAccount(identifier)).thenReturn(buildActiveAccount());
        SubjectSum subject = mockAdminSubject(identifier);
        AuthTokenRequestContext.bindAuthenticatedWorkspaceId("west");
        try (var context = mockStatic(SurenessContextHolder.class)) {
            context.when(SurenessContextHolder::getBindSubject).thenReturn(subject);
            var apiToken = accountService.generateToken("Query", 3600L, AuthTokenScopes.READONLY_QUERY);
            var intakeToken = accountService.generateCollectorIntakeToken("collector", null, 3600L);
            for (String token : List.of(apiToken, intakeToken)) {
                assertEquals("west", JsonWebTokenUtil.parseJwt(token).get(AuthTokenScopes.CLAIM_WORKSPACE_ID));
            }
            Assertions.assertThrows(AuthenticationException.class,
                    () -> accountService.generateToken("Query", 3600L, AuthTokenScopes.READONLY_QUERY, "east"));
            Assertions.assertThrows(AuthenticationException.class,
                    () -> accountService.generateCollectorIntakeToken("collector", "east", 3600L));
            var saved = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao, times(2)).save(saved.capture());
            assertTrue(saved.getAllValues().stream().allMatch(row -> "west".equals(row.getWorkspaceId())));
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void testGenerateTokenPersistsWorkspaceBoundary() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken(
                    "prod ingest",
                    null,
                    AuthTokenScopes.OTLP_INGEST,
                    "prod-west"
            );

            Claims claims = JsonWebTokenUtil.parseJwt(token);
            assertEquals("prod-west", claims.get(AuthTokenScopes.CLAIM_WORKSPACE_ID, String.class));
            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            assertEquals("prod-west", captor.getValue().getWorkspaceId());
        }
    }

    @Test
    void testGenerateCollectorIntakeTokenBindsCollectorAndSignals() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateCollectorIntakeToken("edge-west", "prod-west", 3600L);

            Claims claims = JsonWebTokenUtil.parseJwt(token);
            assertEquals(AuthTokenScopes.OTLP_INGEST,
                    claims.get(AuthTokenScopes.CLAIM_TOKEN_SCOPE, String.class));
            assertEquals(AuthTokenScopes.MANAGED_COLLECTOR_AUDIENCE,
                    claims.get(AuthTokenScopes.CLAIM_TOKEN_AUDIENCE, String.class));
            assertEquals("edge-west", claims.get(AuthTokenScopes.CLAIM_COLLECTOR_ID, String.class));
            assertEquals(List.of("metrics", "logs", "traces"),
                    claims.get(AuthTokenScopes.CLAIM_ALLOWED_SIGNALS, List.class));

            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            assertEquals("edge-west", captor.getValue().getCollectorId());
            assertEquals(AuthTokenScopes.MANAGED_COLLECTOR_AUDIENCE, captor.getValue().getTokenAudience());
        }
    }

    @Test
    void testGenerateTokenRejectsScopeQuotaExceeded() {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.countByStatusAndCreatorAndTokenScopeAndWorkspaceId(
                eq((byte) 0),
                eq(identifier),
                eq(AuthTokenScopes.OTLP_INGEST),
                eq(AuthTokenScopes.DEFAULT_WORKSPACE_ID)))
                .thenReturn(20L);
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            AuthenticationException exception = Assertions.assertThrows(
                    AuthenticationException.class,
                    () -> accountService.generateToken("extra-otlp", null, AuthTokenScopes.OTLP_INGEST)
            );

            assertEquals("Token quota exceeded", exception.getMessage());
            verify(authTokenDao, never()).save(any(AuthToken.class));
        }
    }

    @Test
    void testGenerateTokenNullName() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            accountService.generateToken(null, null);

            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            assertNull(captor.getValue().getName());
        }
    }

    @Test
    void testGenerateTokenWithExpiration() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            LocalDateTime before = LocalDateTime.now();
            accountService.generateToken("Expiring Token", 7200L);

            ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
            verify(authTokenDao).save(captor.capture());
            AuthToken saved = captor.getValue();
            assertNotNull(saved.getExpireTime());
            assertTrue(saved.getExpireTime().isAfter(before.plusSeconds(7100)));
        }
    }

    @Test
    void testGenerateTokenRejectsInvalidExpirationBeforeIssuingOrPersisting() {
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            assertAll(
                    () -> Assertions.assertThrows(
                            IllegalArgumentException.class,
                            () -> accountService.generateToken("invalid", 0L)),
                    () -> Assertions.assertThrows(
                            IllegalArgumentException.class,
                            () -> accountService.generateToken("invalid", -2L)),
                    () -> Assertions.assertThrows(
                            IllegalArgumentException.class,
                            () -> accountService.generateToken("invalid", 3_153_600_001L)));
        }

        verify(accountProvider, never()).loadAccount(any());
        verify(authTokenDao, never()).save(any(AuthToken.class));
    }

    @Test
    void testGenerateTokenRejectsUnsupportedScopeBeforeIssuingOrPersisting() {
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(
                    IllegalArgumentException.class,
                    () -> accountService.generateToken("invalid", 3600L, "plaintext-sentinel"));
        }

        verify(authTokenDao, never()).save(any(AuthToken.class));
    }

    @Test
    void testGenerateTokenHasManagedClaim() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken("test", null);

            Claims claims = JsonWebTokenUtil.parseJwt(token);
            assertEquals(Boolean.TRUE,
                    claims.get(ObservabilityAccessTokenGateway.CLAIM_MANAGED, Boolean.class));
        }
    }

    @Test
    void testListTokensForAdmin() {
        List<AuthToken> expected = List.of(
                AuthToken.builder().id(1L).name("Token1").build(),
                AuthToken.builder().id(2L).name("Token2").build()
        );
        when(authTokenDao.findByStatus((byte) 0)).thenReturn(expected);
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            List<AuthToken> result = accountService.listTokens();

            assertEquals(2, result.size());
            assertEquals("Token1", result.get(0).getName());
        }
    }

    @Test
    void testListTokensForNonAdministratorIsEmpty() {
        SubjectSum subjectSum = mockUserSubject("tom");

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            List<AuthToken> result = accountService.listTokens();

            assertTrue(result.isEmpty());
            verifyNoInteractions(authTokenDao);
        }
    }

    @Test
    void testListTokensForAdminUsesWorkspaceContext() {
        List<AuthToken> expected = List.of(
                AuthToken.builder().id(1L).name("Token1").workspaceId("team-a").build()
        );
        when(authTokenDao.findByStatusAndWorkspaceId((byte) 0, "team-a")).thenReturn(expected);
        SubjectSum subjectSum = mockAdminSubject(identifier);

        AuthTokenRequestContext.bindWorkspaceId("team-a");
        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            List<AuthToken> result = accountService.listTokens();

            assertEquals(1, result.size());
            assertEquals("Token1", result.get(0).getName());
            verify(authTokenDao).findByStatusAndWorkspaceId((byte) 0, "team-a");
            verify(authTokenDao, never()).findByStatus((byte) 0);
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void testListTokensForNonAdministratorIgnoresWorkspaceContext() {
        SubjectSum subjectSum = mockUserSubject("tom");

        AuthTokenRequestContext.bindWorkspaceId("team-a");
        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            List<AuthToken> result = accountService.listTokens();

            assertTrue(result.isEmpty());
            verifyNoInteractions(authTokenDao);
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void testDeleteTokenPersistsRevocation() throws Exception {
        AuthToken token = AuthToken.builder().id(1L).tokenHash("hash123").creator(identifier).build();
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(token));
        when(authTokenDao.findById(1L)).thenReturn(Optional.of(token));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            assertEquals(AccountService.TokenRevocationResult.REVOKED, accountService.deleteToken(1L));
        }

        ArgumentCaptor<AuthToken> captor = ArgumentCaptor.forClass(AuthToken.class);
        verify(authTokenDao).saveAndFlush(captor.capture());
        AuthToken revoked = captor.getValue();
        assertEquals((byte) 1, revoked.getStatus());
        assertEquals(identifier, revoked.getRevokedBy());
        assertNotNull(revoked.getRevokedTime());
        verify(authTokenDao, never()).deleteById(1L);
    }

    @Test
    void testDeleteTokenReportsMissing() throws Exception {
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.empty());
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            assertEquals(AccountService.TokenRevocationResult.MISSING, accountService.deleteToken(1L));
        }

        verify(authTokenDao, never()).saveAndFlush(any(AuthToken.class));
    }

    @Test
    void testDeleteTokenReportsAlreadyRevokedWithoutWritingAgain() throws Exception {
        AuthToken token = AuthToken.builder()
                .id(1L)
                .creator(identifier)
                .status((byte) 1)
                .build();
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(token));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            assertEquals(AccountService.TokenRevocationResult.ALREADY_REVOKED, accountService.deleteToken(1L));
        }

        verify(authTokenDao, never()).saveAndFlush(any(AuthToken.class));
    }

    @Test
    void testDeleteTokenUsesTransactionAndLockedTargetLookup() throws Exception {
        assertAll(
                () -> assertNotNull(AccountServiceImpl.class
                        .getMethod("deleteToken", Long.class)
                        .getAnnotation(Transactional.class)),
                () -> assertNotNull(AuthTokenDao.class
                        .getMethod("findByIdForUpdate", Long.class)));
    }

    @Test
    void testDeleteTokenRejectsUnconfirmedPersistence() {
        AuthToken token = AuthToken.builder().id(1L).tokenHash("hash123").creator(identifier).build();
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(token));
        when(authTokenDao.findById(1L)).thenReturn(Optional.empty());
        SubjectSum subjectSum = mockAdminSubject(identifier);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(IllegalStateException.class, () -> accountService.deleteToken(1L));
        }

        verify(authTokenDao).saveAndFlush(token);
        verify(authTokenDao).findByIdForUpdate(1L);
        verify(authTokenDao).findById(1L);
    }

    @Test
    void testDeleteTokenRejectsNonOwner() {
        AuthToken token = AuthToken.builder().id(1L).tokenHash("hash123").creator("admin").build();
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(token));
        SubjectSum subjectSum = mockUserSubject("tom");

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(AuthenticationException.class, () -> accountService.deleteToken(1L));
        }
    }

    @Test
    void testDeleteTokenRejectsWorkspaceMismatch() {
        AuthToken token = AuthToken.builder()
                .id(1L)
                .tokenHash("hash123")
                .creator(identifier)
                .workspaceId("team-b")
                .status((byte) 0)
                .build();
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(token));
        SubjectSum subjectSum = mockAdminSubject(identifier);

        AuthTokenRequestContext.bindWorkspaceId("team-a");
        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            Assertions.assertThrows(AuthenticationException.class, () -> accountService.deleteToken(1L));
            verify(authTokenDao, never()).saveAndFlush(any(AuthToken.class));
        } finally {
            AuthTokenRequestContext.clear();
        }
    }

    @Test
    void testCheckTokenStatusActive() throws Exception {
        SurenessAccount account = buildActiveAccount();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);
        when(authTokenDao.save(any(AuthToken.class))).thenAnswer(invocation -> invocation.getArgument(0));
        SubjectSum subjectSum = mock(SubjectSum.class);
        when(subjectSum.getPrincipal()).thenReturn(identifier);
        when(subjectSum.hasRole("admin")).thenReturn(true);

        try (var mockedStatic = mockStatic(SurenessContextHolder.class)) {
            mockedStatic.when(SurenessContextHolder::getBindSubject).thenReturn(subjectSum);

            String token = accountService.generateToken("test", null);
            when(authTokenDao.existsByTokenHashAndStatusAndTokenScopeIn(
                    any(String.class),
                    eq((byte) 0),
                    eq(Set.of(AuthTokenScopes.API_ADMIN))))
                    .thenReturn(true);

            String result = accountService.checkTokenStatus(token, AuthTokenScopes.API_ADMIN);

            assertNull(result);
        }
    }

    @Test
    void testCheckTokenStatusRejectsScopeMismatch() {
        when(authTokenDao.existsByTokenHashAndStatusAndTokenScopeIn(
                any(String.class),
                eq((byte) 0),
                eq(Set.of(AuthTokenScopes.API_ADMIN, AuthTokenScopes.READONLY_QUERY))))
                .thenReturn(false);
        when(authTokenDao.existsByTokenHashAndStatus(any(String.class), eq((byte) 0))).thenReturn(true);

        String result = accountService.checkTokenStatus("readonly-token", AuthTokenScopes.READONLY_QUERY);

        assertEquals("Token scope is not allowed", result);
    }

    @Test
    void testCheckTokenStatusRejectsWorkspaceMismatch() {
        when(authTokenDao.existsByTokenHashAndStatusAndTokenScopeInAndWorkspaceId(
                any(String.class),
                eq((byte) 0),
                eq(Set.of(AuthTokenScopes.API_ADMIN, AuthTokenScopes.OTLP_INGEST)),
                eq("prod-west")))
                .thenReturn(false);
        when(authTokenDao.existsByTokenHashAndStatusAndTokenScopeIn(
                any(String.class),
                eq((byte) 0),
                eq(Set.of(AuthTokenScopes.API_ADMIN, AuthTokenScopes.OTLP_INGEST))))
                .thenReturn(true);

        String result = accountService.checkTokenStatus("prod-token", AuthTokenScopes.OTLP_INGEST, "prod-west");

        assertEquals("Token workspace is not allowed", result);
    }

    @Test
    void testCheckTokenStatusRevoked() {
        when(authTokenDao.existsByTokenHashAndStatus(any(String.class), eq((byte) 0))).thenReturn(false);

        String result = accountService.checkTokenStatus("some-revoked-token");

        assertEquals("Token has been revoked", result);
    }

    @Test
    void testCheckTokenStatusReadsStorageOnEveryCall() {
        when(authTokenDao.existsByTokenHashAndStatus(any(String.class), eq((byte) 0))).thenReturn(true);

        // First call - hits DB
        assertNull(accountService.checkTokenStatus("cached-token"));
        // The second call must query current storage again.
        assertNull(accountService.checkTokenStatus("cached-token"));

        verify(authTokenDao, times(2)).existsByTokenHashAndStatus(any(String.class), eq((byte) 0));
    }

    @Test
    void testCheckManagedTokenAccessValid() {
        when(accountProvider.loadAccount(identifier)).thenReturn(buildActiveAccount());

        String result = accountService.checkManagedTokenAccess(identifier, List.of("admin"), null);

        assertNull(result);
    }

    @Test
    void testCheckManagedTokenAccessRejectsDisabledAccount() {
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.TRUE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);

        String result = accountService.checkManagedTokenAccess(identifier, List.of("admin"), null);

        assertEquals("Token owner account is no longer valid", result);
    }

    @Test
    void testCheckManagedTokenAccessRejectsOutdatedRoles() {
        SurenessAccount account = DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(List.of("guest"))
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
        when(accountProvider.loadAccount(identifier)).thenReturn(account);

        String result = accountService.checkManagedTokenAccess(identifier, List.of("admin"), null);

        assertEquals("Token permissions are outdated", result);
    }

    @Test
    void testTouchTokenLastUsedTime() {
        accountService.touchTokenLastUsedTime("some-token-value");

        verify(authTokenDao).updateLastUsedTime(any(String.class), any(LocalDateTime.class));
    }

    @Test
    void testTouchTokenLastUsedTimeThrottled() {
        // First call - should write to DB
        accountService.touchTokenLastUsedTime("throttle-token");
        // Second call within 5 minutes - should be throttled
        accountService.touchTokenLastUsedTime("throttle-token");

        verify(authTokenDao, times(1)).updateLastUsedTime(any(String.class), any(LocalDateTime.class));
    }

    @Test
    void testTouchTokenLastUsedTimeDifferentTokensNotThrottled() {
        accountService.touchTokenLastUsedTime("token-a");
        accountService.touchTokenLastUsedTime("token-b");

        verify(authTokenDao, times(2)).updateLastUsedTime(any(String.class), any(LocalDateTime.class));
    }

    @Test
    void testDeleteTokenIsObservedAfterPriorStatusCheck() throws Exception {
        String tokenValue = "synthetic-owner-revocation";
        String tokenHash = org.apache.hertzbeat.alert.util.CryptoUtils.sha256Hex(tokenValue);
        AuthToken row = AuthToken.builder().id(1L).tokenHash(tokenHash).creator(identifier).status((byte) 0).build();
        when(authTokenDao.existsByTokenHashAndStatus(tokenHash, (byte) 0))
                .thenAnswer(invocation -> row.getStatus() == 0);
        assertNull(accountService.checkTokenStatus(tokenValue));
        when(authTokenDao.findByIdForUpdate(1L)).thenReturn(Optional.of(row));
        when(authTokenDao.findById(1L)).thenReturn(Optional.of(row));
        SubjectSum owner = mockAdminSubject(identifier);
        try (var subject = mockStatic(SurenessContextHolder.class)) {
            subject.when(SurenessContextHolder::getBindSubject).thenReturn(owner);
            assertEquals(AccountService.TokenRevocationResult.REVOKED, accountService.deleteToken(1L));
        }
        assertEquals("Token has been revoked", accountService.checkTokenStatus(tokenValue));
        verify(authTokenDao, times(2)).existsByTokenHashAndStatus(tokenHash, (byte) 0);
        verify(authTokenDao).saveAndFlush(row);
        verify(authTokenDao, never()).deleteById(1L);
    }

    private SurenessAccount buildActiveAccount() {
        return DefaultAccount.builder("app1")
                .setPassword(Md5Util.md5(password + salt))
                .setSalt(salt)
                .setOwnRoles(roles)
                .setDisabledAccount(Boolean.FALSE)
                .setExcessiveAttempts(Boolean.FALSE)
                .build();
    }

    private SubjectSum mockAdminSubject(String principal) {
        SubjectSum subjectSum = mock(SubjectSum.class);
        when(subjectSum.getPrincipal()).thenReturn(principal);
        when(subjectSum.hasRole("admin")).thenReturn(true);
        return subjectSum;
    }

    private SubjectSum mockUserSubject(String principal) {
        SubjectSum subjectSum = mock(SubjectSum.class);
        when(subjectSum.getPrincipal()).thenReturn(principal);
        when(subjectSum.hasRole("admin")).thenReturn(false);
        return subjectSum;
    }
}
