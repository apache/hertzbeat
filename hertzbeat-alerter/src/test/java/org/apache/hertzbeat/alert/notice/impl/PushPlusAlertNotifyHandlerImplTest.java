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
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.HashMap;
import java.util.List;
import java.util.ResourceBundle;
import org.apache.hertzbeat.alert.AlerterProperties;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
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
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;

/**
 * Test case for {@link PushPlusAlertNotifyHandlerImpl}.
 */
@ExtendWith(MockitoExtension.class)
class PushPlusAlertNotifyHandlerImplTest {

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
}
