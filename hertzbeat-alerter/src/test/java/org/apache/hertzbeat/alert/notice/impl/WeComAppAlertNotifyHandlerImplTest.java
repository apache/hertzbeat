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
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestTemplate;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.ResourceBundle;

/**
 * Test case for WeCom App Alert Notify
 */
@ExtendWith(MockitoExtension.class)
class WeComAppAlertNotifyHandlerImplTest {

    @Mock
    private RestTemplate restTemplate;
    
    @Mock
    private ResourceBundle bundle;

    @InjectMocks
    private WeComAppAlertNotifyHandlerImpl weComAppAlertNotifyHandler;

    private NoticeReceiver receiver;
    private GroupAlert groupAlert;
    private NoticeTemplate template;

    @BeforeEach
    public void setUp() {
        receiver = new NoticeReceiver();
        receiver.setId(1L);
        receiver.setName("test-receiver");
        receiver.setCorpId("test-corp-id");
        receiver.setAgentId(22);
        receiver.setAppSecret("test-secret");
        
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
        
        lenient().when(bundle.getString("alerter.notify.title")).thenReturn("Alert Notification");
    }

    @Test
    public void testNotifyAlertSuccess() {
        WeComAppAlertNotifyHandlerImpl.WeChatAppReq weChatAppReq = 
            new WeComAppAlertNotifyHandlerImpl.WeChatAppReq();
        weChatAppReq.setErrCode(0);
        weChatAppReq.setErrMsg("ok");
        
        ResponseEntity<WeComAppAlertNotifyHandlerImpl.WeChatAppReq> responseEntity = 
            new ResponseEntity<>(weChatAppReq, HttpStatus.OK);

        when(restTemplate.getForEntity(any(String.class),
                eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(responseEntity);
        
        when(restTemplate.postForEntity(any(String.class), any(),
                eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(responseEntity);

        weComAppAlertNotifyHandler.send(receiver, template, groupAlert);
    }

    @Test
    public void testNotifyAlertFailure() {
        WeComAppAlertNotifyHandlerImpl.WeChatAppReq weChatAppReq =
                new WeComAppAlertNotifyHandlerImpl.WeChatAppReq();
        weChatAppReq.setErrCode(2);
        weChatAppReq.setErrMsg("error");

        ResponseEntity<WeComAppAlertNotifyHandlerImpl.WeChatAppReq> responseEntity =
                new ResponseEntity<>(weChatAppReq, HttpStatus.BAD_REQUEST);

        when(restTemplate.getForEntity(any(String.class),
                eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(responseEntity);
        
        when(restTemplate.postForEntity(any(String.class), any(),
                eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(responseEntity).thenReturn(responseEntity);
        
        assertThrows(AlertNoticeException.class, 
                () -> weComAppAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void sendsOversizedContentInOrder() {
        receiver.setUserId("ops");
        String firstPart = "😀".repeat(512);
        template.setContent(firstPart + "尾");
        List<String> sent = new ArrayList<>();
        var success = new WeComAppAlertNotifyHandlerImpl.WeChatAppReq();
        success.setErrCode(0);
        when(restTemplate.getForEntity(any(String.class), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(ResponseEntity.ok(new WeComAppAlertNotifyHandlerImpl.WeChatAppReq(0, "ok", "token")));
        when(restTemplate.postForEntity(any(String.class), any(), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenAnswer(call -> {
                    HttpEntity<?> request = call.getArgument(1);
                    var payload = JsonUtil.fromJson(JsonUtil.toJson(request.getBody()));
                    assertEquals("ops", payload.at("/touser").asString());
                    assertEquals(22, payload.at("/agentid").asInt());
                    sent.add(payload.at("/markdown/content").asString());
                    return ResponseEntity.ok(success);
                });

        weComAppAlertNotifyHandler.send(receiver, template, groupAlert);

        assertEquals(List.of(firstPart, "尾"), sent);
    }

    @Test
    void stopsAfterRejectedPart() {
        template.setContent("x".repeat(4097));
        var success = ResponseEntity.ok(new WeComAppAlertNotifyHandlerImpl.WeChatAppReq(0, "ok", "token"));
        var failure = ResponseEntity.ok(new WeComAppAlertNotifyHandlerImpl.WeChatAppReq(1, "rejected", null));
        when(restTemplate.getForEntity(any(String.class), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(success);
        when(restTemplate.postForEntity(any(String.class), any(), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(success).thenReturn(failure);

        assertThrows(AlertNoticeException.class, () -> weComAppAlertNotifyHandler.send(receiver, template, groupAlert));

        verify(restTemplate, times(2)).postForEntity(any(String.class), any(), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class));
    }
}
