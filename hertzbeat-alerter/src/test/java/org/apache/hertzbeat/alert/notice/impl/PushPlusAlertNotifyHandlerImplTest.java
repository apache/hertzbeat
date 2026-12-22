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
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import java.util.HashMap;
import java.util.List;
import java.util.ResourceBundle;
import java.util.stream.Collectors;
import org.apache.hertzbeat.alert.AlerterProperties;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.alert.util.NoticeReceiverMaskUtil;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

/**
 * Test case for {@link PushPlusAlertNotifyHandlerImpl}.
 */
@ExtendWith(MockitoExtension.class)
class PushPlusAlertNotifyHandlerImplTest {

    private static final String SYNTHETIC_TOKEN = "synthetic-pushplus-token-7f3a9c";

    @Mock
    private RestTemplate restTemplate;

    @Mock
    private AlerterProperties alerterProperties;

    @Mock
    private ResourceBundle bundle;

    @InjectMocks
    private PushPlusAlertNotifyHandlerImpl pushPlusAlertNotifyHandler;

    private NoticeReceiver receiver;
    private GroupAlert groupAlert;
    private NoticeTemplate template;

    @BeforeEach
    void setUp() {
        receiver = new NoticeReceiver();
        receiver.setId(1L);
        receiver.setName("pushplus-receiver");
        receiver.setType((byte) 18);
        receiver.setPushPlusToken("pushplus-test-token-1234");

        SingleAlert singleAlert = new SingleAlert();
        singleAlert.setLabels(new HashMap<>());
        singleAlert.getLabels().put("severity", "critical");
        singleAlert.getLabels().put("alertname", "Test Alert");
        groupAlert = new GroupAlert();
        groupAlert.setAlerts(List.of(singleAlert));

        template = new NoticeTemplate();
        template.setId(1L);
        template.setName("test-template");
        template.setContent("test content");

        lenient().when(alerterProperties.getPushPlusWebhookUrl())
                .thenReturn("https://www.pushplus.plus/send");
        lenient().when(bundle.getString("alerter.notify.title")).thenReturn("Alert Notification");
    }

    @Test
    void testType() {
        assertEquals(18, pushPlusAlertNotifyHandler.type());
    }

    @Test
    void testNotifyAlertSuccess() {
        CommonRobotNotifyResp successResp = new CommonRobotNotifyResp();
        successResp.setCode(200);
        successResp.setMsg("success");
        ResponseEntity<CommonRobotNotifyResp> responseEntity =
                new ResponseEntity<>(successResp, HttpStatus.OK);
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class))).thenReturn(responseEntity);

        pushPlusAlertNotifyHandler.send(receiver, template, groupAlert);

        ArgumentCaptor<HttpEntity> entityCaptor = ArgumentCaptor.forClass(HttpEntity.class);
        verify(restTemplate).postForEntity(
                eq("https://www.pushplus.plus/send"),
                entityCaptor.capture(),
                eq(CommonRobotNotifyResp.class));
        PushPlusAlertNotifyHandlerImpl.PushPlusNotifyDto body =
                (PushPlusAlertNotifyHandlerImpl.PushPlusNotifyDto) entityCaptor.getValue().getBody();
        assertEquals("pushplus-test-token-1234", body.getToken());
        assertEquals("Alert Notification", body.getTitle());
        assertEquals("test content", body.getContent());
        assertEquals("html", body.getTemplate());
    }

    @Test
    void testNotifyAlertFailureWhenCodeIsNot200() {
        CommonRobotNotifyResp failResp = new CommonRobotNotifyResp();
        failResp.setCode(500);
        failResp.setMsg("invalid token");
        ResponseEntity<CommonRobotNotifyResp> responseEntity =
                new ResponseEntity<>(failResp, HttpStatus.OK);
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class))).thenReturn(responseEntity);

        assertThrows(AlertNoticeException.class,
                () -> pushPlusAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void testNotifyAlertFailureWhenHttpNotOk() {
        ResponseEntity<CommonRobotNotifyResp> responseEntity =
                new ResponseEntity<>(HttpStatus.BAD_REQUEST);
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class))).thenReturn(responseEntity);

        assertThrows(AlertNoticeException.class,
                () -> pushPlusAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void testNotifyAlertFailureWhenMissingToken() {
        receiver.setPushPlusToken("");
        assertThrows(AlertNoticeException.class,
                () -> pushPlusAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void testProviderErrorRedactsEchoedTrimmedTokenBeforeLoggingAndThrowing() {
        receiver.setPushPlusToken("  " + SYNTHETIC_TOKEN + "  ");
        CommonRobotNotifyResp failResp = new CommonRobotNotifyResp();
        failResp.setCode(500);
        failResp.setMsg("provider echoed token " + SYNTHETIC_TOKEN);
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class)))
                .thenReturn(new ResponseEntity<>(failResp, HttpStatus.OK));

        Logger logger = (Logger) LoggerFactory.getLogger(PushPlusAlertNotifyHandlerImpl.class);
        ListAppender<ILoggingEvent> appender = new ListAppender<>();
        appender.start();
        logger.addAppender(appender);

        AlertNoticeException exception;
        try {
            exception = assertThrows(AlertNoticeException.class,
                    () -> pushPlusAlertNotifyHandler.send(receiver, template, groupAlert));
        } finally {
            logger.detachAppender(appender);
        }

        String logs = appender.list.stream()
                .map(ILoggingEvent::getFormattedMessage)
                .collect(Collectors.joining("\n"));
        assertTrue(logs.contains("Send PushPlus notification failed"), logs);
        assertTrue(logs.contains(NoticeReceiverMaskUtil.SECRET_MASK), logs);
        assertFalse(logs.contains(SYNTHETIC_TOKEN), logs);
        assertTrue(exception.getMessage().contains(NoticeReceiverMaskUtil.SECRET_MASK), exception.getMessage());
        assertFalse(exception.getMessage().contains(SYNTHETIC_TOKEN), exception.getMessage());
    }

    @Test
    void testTransportExceptionRedactsEffectiveTrimmedToken() {
        receiver.setPushPlusToken("  " + SYNTHETIC_TOKEN + "  ");
        when(restTemplate.postForEntity(
                any(String.class),
                any(),
                eq(CommonRobotNotifyResp.class)))
                .thenThrow(new ResourceAccessException("provider failed for token " + SYNTHETIC_TOKEN));

        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> pushPlusAlertNotifyHandler.send(receiver, template, groupAlert));

        assertTrue(exception.getMessage().contains(NoticeReceiverMaskUtil.SECRET_MASK), exception.getMessage());
        assertFalse(exception.getMessage().contains(SYNTHETIC_TOKEN), exception.getMessage());
    }
}
