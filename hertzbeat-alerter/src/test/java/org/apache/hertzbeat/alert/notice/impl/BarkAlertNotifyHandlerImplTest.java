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

package org.apache.hertzbeat.alert.notice.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.ResourceBundle;
import org.apache.hertzbeat.alert.AlerterProperties;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

/**
 * Test case for {@link BarkAlertNotifyHandlerImpl}
 */
@ExtendWith(MockitoExtension.class)
class BarkAlertNotifyHandlerImplTest {

    private static final String DEVICE_KEY = "bark-device-key-for-test";

    @Mock
    private RestTemplate restTemplate;

    @Mock
    private RestTemplate notificationRestTemplate;

    @Mock
    private AlerterProperties alerterProperties;

    @Mock
    private ResourceBundle bundle;

    @InjectMocks
    private BarkAlertNotifyHandlerImpl barkHandler;

    private NoticeReceiver receiver;
    private NoticeTemplate template;

    @BeforeEach
    public void setUp() {
        receiver = new NoticeReceiver();
        receiver.setId(1L);
        receiver.setName("bark-test");
        receiver.setBarkServerUrl("https://bark.example.com");
        receiver.setBarkDeviceKey(DEVICE_KEY);

        template = new NoticeTemplate();
        template.setId(1L);
        template.setName("test-template");
        template.setContent("test alert content");

        lenient().when(alerterProperties.getBarkDefaultServerUrl()).thenReturn("https://api.day.app");
        lenient().when(alerterProperties.getConsoleUrl()).thenReturn("https://console.hertzbeat.com");
        lenient().when(bundle.getString("alerter.notify.title")).thenReturn("HertzBeat Alert");
        // Allowlist the hosts used by the success tests so they stay deterministic
        // (no real DNS resolution, no dependence on the CI network)
        lenient().when(alerterProperties.getInternalUrlAllowlist())
                .thenReturn(Arrays.asList("bark.example.com", "api.day.app"));
    }

    @Test
    void testSendRejectsInternalServerUrlWithoutAllowlist() {
        // localhost is not in the allowlist here -> rejected before any HTTP call
        when(alerterProperties.getInternalUrlAllowlist()).thenReturn(Collections.emptyList());
        receiver.setBarkServerUrl("http://localhost:8080");

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
        assertTrue(exception.getMessage().contains("Bark server URL rejected"));
        verifyNoInteractions(notificationRestTemplate, restTemplate);
    }

    @Test
    void testSendAllowsInternalServerUrlViaAllowlist() {
        // Administrator explicitly allows a self-hosted Bark server on an internal address
        when(alerterProperties.getInternalUrlAllowlist()).thenReturn(Collections.singletonList("localhost"));
        receiver.setBarkServerUrl("http://localhost:8080");
        mockResponse(successResponse(), HttpStatus.OK);

        barkHandler.send(receiver, template, buildGroupAlert("firing", "critical"));

        assertEquals("http://localhost:8080/push", capturedUrl());
    }

    @Test
    void testType() {
        assertEquals(18, barkHandler.type());
    }

    @Test
    void testSendPostsJsonBodyToPushEndpoint() throws Exception {
        mockResponse(successResponse(), HttpStatus.OK);

        barkHandler.send(receiver, template, buildGroupAlert("firing", "critical"));

        ArgumentCaptor<String> urlCaptor = ArgumentCaptor.forClass(String.class);
        @SuppressWarnings("unchecked")
        ArgumentCaptor<HttpEntity<BarkAlertNotifyHandlerImpl.BarkPushDto>> entityCaptor =
                ArgumentCaptor.forClass(HttpEntity.class);
        verify(notificationRestTemplate).postForEntity(urlCaptor.capture(), entityCaptor.capture(),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class));

        assertEquals("https://bark.example.com/push", urlCaptor.getValue());
        assertFalse(urlCaptor.getValue().contains(DEVICE_KEY));
        assertEquals(MediaType.APPLICATION_JSON, entityCaptor.getValue().getHeaders().getContentType());

        Map<?, ?> json = toJsonMap(entityCaptor.getValue().getBody());
        assertEquals(DEVICE_KEY, json.get("device_key"));
        assertEquals("HertzBeat Alert", json.get("title"));
        assertEquals("test alert content", json.get("body"));
        assertEquals("HertzBeat", json.get("group"));
        assertEquals("timeSensitive", json.get("level"));
        assertEquals("https://console.hertzbeat.com", json.get("url"));
        assertFalse(json.containsKey("deviceKey"));
    }

    @Test
    void testSendOmitsUrlWhenConsoleUrlIsBlank() {
        when(alerterProperties.getConsoleUrl()).thenReturn("");
        mockResponse(successResponse(), HttpStatus.OK);

        barkHandler.send(receiver, template, buildGroupAlert("firing", "warning"));

        @SuppressWarnings("unchecked")
        ArgumentCaptor<HttpEntity<BarkAlertNotifyHandlerImpl.BarkPushDto>> entityCaptor =
                ArgumentCaptor.forClass(HttpEntity.class);
        verify(notificationRestTemplate).postForEntity(anyString(), entityCaptor.capture(),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class));
        Map<?, ?> json = toJsonMap(entityCaptor.getValue().getBody());
        assertEquals(DEVICE_KEY, json.get("device_key"));
        assertFalse(json.containsKey("url"));
    }

    @Test
    void testSendUsesDefaultServerWhenEmpty() {
        receiver.setBarkServerUrl("");
        mockResponse(successResponse(), HttpStatus.OK);

        barkHandler.send(receiver, template, buildGroupAlert("firing", "info"));

        assertEquals("https://api.day.app/push", capturedUrl());
    }

    @Test
    void testServerUrlTrailingSlashRemoved() {
        receiver.setBarkServerUrl(" https://bark.example.com// ");
        mockResponse(successResponse(), HttpStatus.OK);

        barkHandler.send(receiver, template, buildGroupAlert("firing", "info"));

        assertEquals("https://bark.example.com/push", capturedUrl());
    }

    @Test
    void testSendFailsOnNonOkStatus() {
        mockResponse(successResponse(), HttpStatus.INTERNAL_SERVER_ERROR);

        assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
    }

    @Test
    void testSendFailsWhenResponseCodeIsNotSuccess() {
        BarkAlertNotifyHandlerImpl.BarkPushResp failed = new BarkAlertNotifyHandlerImpl.BarkPushResp();
        failed.setCode(400);
        failed.setMessage("failed to get device token");
        mockResponse(failed, HttpStatus.OK);

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
        assertTrue(exception.getMessage().contains("400"));
        assertTrue(exception.getMessage().contains("failed to get device token"));
        assertFalse(exception.getMessage().contains(DEVICE_KEY));
    }

    @Test
    void testSendFailsWhenResponseBodyIsMissing() {
        mockResponse(null, HttpStatus.OK);

        assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
    }

    @Test
    void testSendNetworkError() {
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenThrow(new ResourceAccessException("Connection refused"));

        assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "warning")));
    }

    @Test
    void testSendMasksDeviceKeyOnHttpClientError() {
        String errorBody = "{\"code\":400,\"message\":\"failed to get [" + DEVICE_KEY + "] device token from database\"}";
        HttpClientErrorException httpError = HttpClientErrorException.create(
                "400 Bad Request: \"" + errorBody + "\"",
                HttpStatus.BAD_REQUEST,
                "Bad Request",
                HttpHeaders.EMPTY,
                errorBody.getBytes(StandardCharsets.UTF_8),
                StandardCharsets.UTF_8);
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenThrow(httpError);

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
        assertFalse(exception.getMessage().contains(DEVICE_KEY));
        assertTrue(exception.getMessage().contains("failed to get [******] device token from database"));
    }

    @Test
    void testSendMasksDeviceKeyWhenResponseCodeIsNotSuccess() {
        BarkAlertNotifyHandlerImpl.BarkPushResp failed = new BarkAlertNotifyHandlerImpl.BarkPushResp();
        failed.setCode(400);
        failed.setMessage("failed to get [" + DEVICE_KEY + "] device token from database");
        mockResponse(failed, HttpStatus.OK);

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> barkHandler.send(receiver, template, buildGroupAlert("firing", "critical")));
        assertFalse(exception.getMessage().contains(DEVICE_KEY));
        assertTrue(exception.getMessage().contains("failed to get [******] device token from database"));
    }

    @Test
    void testMapLevel() {
        assertEquals("timeSensitive", barkHandler.mapLevel(buildGroupAlert("firing", "emergency")));
        assertEquals("timeSensitive", barkHandler.mapLevel(buildGroupAlert("firing", "critical")));
        assertEquals("active", barkHandler.mapLevel(buildGroupAlert("firing", "warning")));
        assertEquals("active", barkHandler.mapLevel(buildGroupAlert("firing", null)));
        assertEquals("passive", barkHandler.mapLevel(buildGroupAlert("resolved", "critical")));
    }

    @Test
    void testMapLevelWithoutCommonLabels() {
        GroupAlert alert = buildGroupAlert("firing", "critical");
        alert.setCommonLabels(null);

        assertEquals("active", barkHandler.mapLevel(alert));
    }

    private BarkAlertNotifyHandlerImpl.BarkPushResp successResponse() {
        BarkAlertNotifyHandlerImpl.BarkPushResp response = new BarkAlertNotifyHandlerImpl.BarkPushResp();
        response.setCode(200);
        response.setMessage("success");
        return response;
    }

    private void mockResponse(BarkAlertNotifyHandlerImpl.BarkPushResp body, HttpStatus status) {
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenReturn(new ResponseEntity<>(body, status));
    }

    private Map<?, ?> toJsonMap(BarkAlertNotifyHandlerImpl.BarkPushDto body) {
        return JsonUtil.fromJson(JsonUtil.toJson(body), Map.class);
    }

    private String capturedUrl() {
        ArgumentCaptor<String> urlCaptor = ArgumentCaptor.forClass(String.class);
        verify(notificationRestTemplate).postForEntity(urlCaptor.capture(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class));
        return urlCaptor.getValue();
    }

    private GroupAlert buildGroupAlert(String status, String severity) {
        GroupAlert groupAlert = new GroupAlert();
        groupAlert.setStatus(status);

        Map<String, String> commonLabels = new HashMap<>();
        if (severity != null) {
            commonLabels.put("severity", severity);
        }
        groupAlert.setCommonLabels(commonLabels);
        groupAlert.setCommonAnnotations(new HashMap<>());
        groupAlert.setGroupLabels(new HashMap<>());

        SingleAlert singleAlert = new SingleAlert();
        singleAlert.setLabels(new HashMap<>());
        singleAlert.setAnnotations(new HashMap<>());
        if (severity != null) {
            singleAlert.getLabels().put("severity", severity);
        }

        List<SingleAlert> alerts = new ArrayList<>();
        alerts.add(singleAlert);
        groupAlert.setAlerts(alerts);

        return groupAlert;
    }
}
