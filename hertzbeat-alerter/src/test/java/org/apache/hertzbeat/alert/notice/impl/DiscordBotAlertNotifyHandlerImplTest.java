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
import static org.mockito.Mockito.when;

import org.apache.hertzbeat.alert.AlerterProperties;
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
 * Test case for Discord Bot Alert Notify
 */
@ExtendWith(MockitoExtension.class)
class DiscordBotAlertNotifyHandlerImplTest {

    @Mock
    private RestTemplate restTemplate;
    
    @Mock
    private AlerterProperties alerterProperties;
    
    @Mock
    private ResourceBundle bundle;

    @InjectMocks
    private DiscordBotAlertNotifyHandlerImpl discordBotAlertNotifyHandler;

    private NoticeReceiver receiver;
    private GroupAlert groupAlert;
    private NoticeTemplate template;

    @BeforeEach
    public void setUp() {
        receiver = new NoticeReceiver();
        receiver.setId(1L);
        receiver.setName("test-receiver");
        receiver.setDiscordChannelId("test-channel");
        receiver.setDiscordBotToken("test-token");
        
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
        
        when(alerterProperties.getDiscordWebhookUrl()).thenReturn("http://test.url/channels/test-channel/messages");
        when(bundle.getString("alerter.notify.title")).thenReturn("Alert Notification");
    }

    @Test
    public void testNotifyAlertWithInvalidToken() {
        receiver.setDiscordBotToken(null);
        
        assertThrows(AlertNoticeException.class, 
                () -> discordBotAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    public void testNotifyAlertSuccess() {
        DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO responseDTO = new DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO();
        responseDTO.setId("test-id");
        ResponseEntity<DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO> responseEntity = new ResponseEntity<>(responseDTO, HttpStatus.OK);
        
        when(restTemplate.postForEntity(
                eq("http://test.url/channels/test-channel/messages"),
                any(),
                eq(DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO.class)
        )).thenReturn(responseEntity);
        
        discordBotAlertNotifyHandler.send(receiver, template, groupAlert);
    }

    @Test
    public void testNotifyAlertFailure() {
        ResponseEntity<String> responseEntity = new ResponseEntity<>("Error", HttpStatus.BAD_REQUEST);
        
        when(restTemplate.postForEntity(
                eq("http://test.url/channels/test-channel/messages"),
                any(),
                eq(String.class)
        )).thenReturn(responseEntity);
        
        assertThrows(AlertNoticeException.class, 
                () -> discordBotAlertNotifyHandler.send(receiver, template, groupAlert));
    }

    @Test
    void sendsOversizedContentInOrder() {
        String firstPart = "😀".repeat(2048);
        template.setContent(firstPart + "尾");
        List<String> sent = new ArrayList<>();
        var success = new DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO();
        success.setId("message-id");
        when(restTemplate.postForEntity(any(String.class), any(), eq(DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO.class)))
                .thenAnswer(call -> {
                    HttpEntity<?> request = call.getArgument(1);
                    var payload = JsonUtil.fromJson(JsonUtil.toJson(request.getBody()));
                    assertEquals("[Alert Notification]", payload.at("/embeds/0/title").asString());
                    sent.add(payload.at("/embeds/0/description").asString());
                    return ResponseEntity.ok(success);
                });

        discordBotAlertNotifyHandler.send(receiver, template, groupAlert);

        assertEquals(List.of(firstPart, "尾"), sent);
    }
}
