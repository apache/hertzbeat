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

import static org.junit.jupiter.api.Assertions.assertDoesNotThrow;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.jsonPath;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import org.apache.hertzbeat.alert.AlerterProperties;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.ResourceBundle;

/**
 * Test case for ServerChan Alert Notify
 */
@ExtendWith(MockitoExtension.class)
class ServerChanAlertNotifyHandlerImplTest {
    
    @Mock
    private RestTemplate restTemplate;
    
    @Mock
    private AlerterProperties alerterProperties;
    
    @Mock
    private ResourceBundle bundle;
    
    @InjectMocks
    private ServerChanAlertNotifyHandlerImpl serverChanAlertNotifyHandler;
    
    private NoticeReceiver receiver;
    private GroupAlert groupAlert;
    private NoticeTemplate template;
    
    @BeforeEach
    public void setUp() {
        receiver = new NoticeReceiver();
        receiver.setId(1L);
        receiver.setName("test-receiver");
        receiver.setAccessToken("test-token");
        receiver.setServerChanToken("SCT-test-token");
        
        groupAlert = new GroupAlert();
        SingleAlert singleAlert = new SingleAlert();
        singleAlert.setLabels(new HashMap<>());
        singleAlert.getLabels().put("severity", "critical");
        singleAlert.getLabels().put("alertname", "Test Alert");
        
        List<SingleAlert> alerts = new ArrayList<>();
        alerts.add(singleAlert);
        groupAlert.setAlerts(alerts);
        
        template = new NoticeTemplate();
        template.setId(1L);
        template.setName("test-template");
        template.setContent("test content");
        
        lenient().when(alerterProperties.getServerChanWebhookUrl())
                .thenReturn("https://sctapi.ftqq.com/%s.send");
        lenient().when(bundle.getString("alerter.notify.title")).thenReturn("Alert Notification");
    }
    
    @Test
    public void testNotifyAlertSuccess() {
        CommonRobotNotifyResp successResp = new CommonRobotNotifyResp();
        successResp.setCode(0);
        successResp.setMsg("success");
        ResponseEntity<CommonRobotNotifyResp> responseEntity = new ResponseEntity<>(successResp, HttpStatus.OK);
        
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class))).thenReturn(responseEntity);
        
        serverChanAlertNotifyHandler.send(receiver, template, groupAlert);
    }
    
    @Test
    public void testNotifyAlertWithInvalidUrl() {
        when(alerterProperties.getServerChanWebhookUrl()).thenReturn("http://invalid-url.com/%s");
        
        assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void testNotifyAlertWithSuccessfulJsonResponse() {
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT-test-token.send"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{\"pushid\":\"test-push\"}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @ParameterizedTest
    @ValueSource(ints = {1, -1})
    void testNotifyAlertRejectsBusinessErrorDespiteHttpSuccess(int code) {
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT-test-token.send"))
                .andRespond(withSuccess("{\"code\":" + code + ",\"message\":\"request rejected\"}",
                        MediaType.APPLICATION_JSON));

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertTrue(exception.getMessage().contains("code " + code));
        mockServer.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "null", "{}", "{\"code\":null}", "{\"errcode\":0}"})
    void testNotifyAlertRejectsMissingSuccessCode(String responseBody) {
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT-test-token.send"))
                .andRespond(withSuccess(responseBody, MediaType.APPLICATION_JSON));

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertTrue(exception.getMessage().contains("missing code"));
        mockServer.verify();
    }

    @Test
    void testNotifyAlertRejectsMalformedJson() {
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT-test-token.send"))
                .andRespond(withSuccess("{invalid-json", MediaType.APPLICATION_JSON));

        assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertRejectsHttpErrorEvenWithSuccessCode() {
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT-test-token.send"))
                .andRespond(withStatus(HttpStatus.INTERNAL_SERVER_ERROR)
                        .contentType(MediaType.APPLICATION_JSON).body("{\"code\":0}"));

        assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertWrapsTransportFailure() {
        when(restTemplate.postForEntity(any(String.class), any(), eq(CommonRobotNotifyResp.class)))
                .thenThrow(new ResourceAccessException("connection timed out"));

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertTrue(exception.getMessage().contains("[ServerChan Notify Error]"));
    }

    @Test
    void testNotifyAlertWithServerChanMaxSendKey() {
        String sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        receiver.setServerChanToken(sendKey);
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://12345.max.ft07.com/scx-12345-AbCdEfGhIjKlMnOpQrStUvWx.send"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.title").value("Alert Notification"))
                .andExpect(jsonPath("$.desp").value("test content"))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{\"pushid\":\"max-push\"}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertWithServerChanMaxSendKeyTrimsWhitespace() {
        receiver.setServerChanToken("  scx-12345-AbCdEfGhIjKlMnOpQrStUvWx \n");
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://12345.max.ft07.com/scx-12345-AbCdEfGhIjKlMnOpQrStUvWx.send"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertWithServerChan3SendKey() {
        receiver.setServerChanToken("sctp12345tAbCdEf");
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://12345.push.ft07.com/send/sctp12345tAbCdEf.send"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.title").value("Alert Notification"))
                .andExpect(jsonPath("$.desp").value("test content"))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertWithTurboSendKey() {
        receiver.setServerChanToken("SCT12345TAbCdEf");
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCT12345TAbCdEf.send"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.title").value("Alert Notification"))
                .andExpect(jsonPath("$.desp").value("test content"))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @Test
    void testNotifyAlertPreservesCaseSensitivityForUppercaseScxPrefix() {
        receiver.setServerChanToken("SCX-12345-AbCdEf");
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://sctapi.ftqq.com/SCX-12345-AbCdEf.send"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "scx-0-abc",
            "scx-abc-def",
            "scx-1-",
            "scx-1",
            "scx-123456789012345678901-abc",
            "scx-12345-abc/def",
            "scx-12345-abc?foo=bar"
    })
    void testNotifyAlertRejectsInvalidServerChanMaxSendKeys(String invalidSendKey) {
        receiver.setServerChanToken(invalidSendKey);

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertFalse(exception.getMessage().contains(invalidSendKey));
        verifyNoInteractions(restTemplate);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "sctp",
            "sctpabc",
            "sctp12345",
            "sctptabc",
            "sctp12345tAbC/def"
    })
    void testNotifyAlertRejectsInvalidServerChan3SendKeys(String invalidSendKey) {
        receiver.setServerChanToken(invalidSendKey);

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertFalse(exception.getMessage().contains(invalidSendKey));
        verifyNoInteractions(restTemplate);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "   ", "\t\n"})
    void testNotifyAlertRejectsBlankSendKey(String blankSendKey) {
        receiver.setServerChanToken(blankSendKey);

        assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        verifyNoInteractions(restTemplate);
    }

    @Test
    void testNotifyAlertRejectsNullSendKey() {
        receiver.setServerChanToken(null);

        assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        verifyNoInteractions(restTemplate);
    }

    @Test
    void testNotifyAlertInvalidUrlDoesNotLeakSendKey() {
        String sendKey = "SCT12345TAbCdEf";
        receiver.setServerChanToken(sendKey);
        when(alerterProperties.getServerChanWebhookUrl()).thenReturn("http://invalid-url.com/%s");

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertFalse(exception.getMessage().contains(sendKey));
        assertFalse(exception.getMessage().contains("invalid-url.com"));
        verifyNoInteractions(restTemplate);
    }

    @Test
    void testNotifyAlertTransportFailureRedactsSendKey() {
        String sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        receiver.setServerChanToken(sendKey);
        when(restTemplate.postForEntity(any(String.class), any(), eq(CommonRobotNotifyResp.class)))
                .thenThrow(new ResourceAccessException(
                        "I/O error on POST request for \"https://12345.max.ft07.com/" + sendKey + ".send\": timeout"));

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertTrue(exception.getMessage().contains("[ServerChan Notify Error]"));
        assertFalse(exception.getMessage().contains(sendKey));
    }

    @Test
    void testNotifyAlertRejectsSpoofedSubdomainUrl() {
        String sendKey = "SCT12345TAbCdEf";
        receiver.setServerChanToken(sendKey);
        when(alerterProperties.getServerChanWebhookUrl()).thenReturn("https://sctapi.ftqq.com.evil.com/%s.send");

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertFalse(exception.getMessage().contains(sendKey));
        verifyNoInteractions(restTemplate);
    }

    @Test
    void testNotifyAlertRejectsInvalidConfiguredMaxWebhookUrl() {
        String sendKey = "scx-12345-AbCdEfGhIjKlMnOpQrStUvWx";
        receiver.setServerChanToken(sendKey);
        when(alerterProperties.getServerChanMaxWebhookUrl()).thenReturn("http://evil.example/%s/%s.send");

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        assertFalse(exception.getMessage().contains(sendKey));
        verifyNoInteractions(restTemplate);
    }

    @ParameterizedTest
    @ValueSource(strings = {
            "scx-1-aB",
            "scx-12345678901234567890-AbCdEf"
    })
    void testNotifyAlertAcceptsMaxUidBoundaries(String sendKey) {
        String uid = sendKey.split("-")[1];
        receiver.setServerChanToken(sendKey);
        MockRestServiceServer mockServer = createMockServer();
        mockServer.expect(requestTo("https://" + uid + ".max.ft07.com/" + sendKey + ".send"))
                .andExpect(method(HttpMethod.POST))
                .andRespond(withSuccess("{\"code\":0,\"message\":\"\",\"data\":{}}",
                        MediaType.APPLICATION_JSON));

        assertDoesNotThrow(() -> serverChanAlertNotifyHandler.send(receiver, template, groupAlert));

        mockServer.verify();
    }

    private MockRestServiceServer createMockServer() {
        RestTemplate realRestTemplate = new RestTemplate();
        MockRestServiceServer mockServer = MockRestServiceServer.createServer(realRestTemplate);
        ReflectionTestUtils.setField(serverChanAlertNotifyHandler, "restTemplate", realRestTemplate);
        return mockServer;
    }
}
