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

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyByte;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.when;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import ch.qos.logback.core.read.ListAppender;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import org.apache.hertzbeat.alert.AlerterProperties;
import org.apache.hertzbeat.alert.AlerterWorkerPool;
import org.apache.hertzbeat.alert.config.AlertSseManager;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.alert.notice.AlertNotifyHandler;
import org.apache.hertzbeat.alert.notice.AlertStoreHandler;
import org.apache.hertzbeat.alert.service.NoticeConfigService;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeRule;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.entity.alerter.SingleAlert;
import org.apache.hertzbeat.plugin.runner.PluginRunner;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.slf4j.LoggerFactory;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestTemplate;

/**
 * Sends through the real notify handlers and {@link AlertNoticeDispatch}, with synthetic receiver secrets that the
 * mocked provider echoes back, and checks that neither the test-send error nor any handler or dispatch log line
 * contains a secret, while the status information stays readable.
 */
@ExtendWith(MockitoExtension.class)
class NotifyHandlerSecretRedactionTest {

    private static final String TELEGRAM_TOKEN = "1499012345:AAEOB_wEYS-DZyPM3h5NzI8voJM";
    private static final String SLACK_WEBHOOK_URL =
            "https://hooks.slack.com/services/T0SYNTH01/B0SYNTH02/synthSlackSecret0123456789";
    private static final String DISCORD_TOKEN = "MTE5OTk5OTk5OTk5OTk5OTk5OQ.synth.discordBotTokenSecret";
    private static final String NTFY_TOKEN = "tk_synthntfysecret0123456789abcd";
    private static final String WPUSH_TOKEN = "wpush-synth-apikey-0123456789";
    private static final String FEISHU_APP_SECRET = "synthFeiShuAppSecret0123456789abcd";
    private static final String BARK_DEVICE_KEY = "synthBarkDeviceKey0123";
    private static final String WECOM_APP_SECRET = "synthWeComAppSecret0123456789abcdefghijkl";

    @Mock
    private RestTemplate restTemplate;

    @Mock
    private RestTemplate notificationRestTemplate;

    @Mock
    private AlerterWorkerPool workerPool;

    @Mock
    private NoticeConfigService noticeConfigService;

    @Mock
    private AlertStoreHandler alertStoreHandler;

    @Mock
    private PluginRunner pluginRunner;

    @Mock
    private AlertSseManager emitterManager;

    @Mock
    private ApplicationEventPublisher eventPublisher;

    private AlertNoticeDispatch dispatch;
    private NoticeTemplate template;
    private GroupAlert alert;
    private Logger noticeLogger;
    private Level originalLevel;
    private ListAppender<ILoggingEvent> appender;

    @BeforeEach
    void setUp() {
        AlerterProperties properties = new AlerterProperties();
        // allowlisted so the Ntfy and Bark SSRF checks pass without DNS resolution
        properties.setInternalUrlAllowlist(List.of("ntfy.example.com", "bark.example.com"));

        SlackAlertNotifyHandlerImpl slack = new SlackAlertNotifyHandlerImpl(restTemplate);
        slack.alerterProperties = properties;
        TelegramBotAlertNotifyHandlerImpl telegram = new TelegramBotAlertNotifyHandlerImpl();
        telegram.restTemplate = restTemplate;
        telegram.alerterProperties = properties;
        DiscordBotAlertNotifyHandlerImpl discord = new DiscordBotAlertNotifyHandlerImpl();
        discord.restTemplate = restTemplate;
        discord.alerterProperties = properties;
        NtfyAlertNotifyHandlerImpl ntfy = new NtfyAlertNotifyHandlerImpl();
        ntfy.alerterProperties = properties;
        ReflectionTestUtils.setField(ntfy, "notificationRestTemplate", notificationRestTemplate);
        BarkAlertNotifyHandlerImpl bark = new BarkAlertNotifyHandlerImpl();
        bark.alerterProperties = properties;
        ReflectionTestUtils.setField(bark, "notificationRestTemplate", notificationRestTemplate);
        WpushAlertNotifyHandlerImpl wpush = new WpushAlertNotifyHandlerImpl();
        wpush.restTemplate = restTemplate;
        wpush.alerterProperties = properties;
        WeComAppAlertNotifyHandlerImpl weComApp = new WeComAppAlertNotifyHandlerImpl(restTemplate);
        weComApp.alerterProperties = properties;
        FeiShuAppAlertNotifyHandlerImpl feiShuApp = new FeiShuAppAlertNotifyHandlerImpl(restTemplate, properties);
        List<AlertNotifyHandler> handlers = List.of(slack, telegram, discord, ntfy, bark, wpush, weComApp, feiShuApp);
        dispatch = new AlertNoticeDispatch(workerPool, noticeConfigService, alertStoreHandler, handlers,
                pluginRunner, emitterManager, eventPublisher);

        template = new NoticeTemplate();
        template.setId(1L);
        template.setName("test-template");
        template.setContent("test alert content");
        lenient().when(noticeConfigService.getDefaultNoticeTemplateByType(anyByte())).thenReturn(template);

        alert = GroupAlert.builder()
                .id(1L)
                .workspaceId("default")
                .status("firing")
                .alerts(Collections.singletonList(SingleAlert.builder()
                        .id(2L)
                        .workspaceId("default")
                        .status("firing")
                        .content("test-content")
                        .build()))
                .build();

        // the handlers and the dispatcher all log below this package
        noticeLogger = (Logger) LoggerFactory.getLogger("org.apache.hertzbeat.alert.notice");
        originalLevel = noticeLogger.getLevel();
        noticeLogger.setLevel(Level.DEBUG);
        appender = new ListAppender<>();
        appender.start();
        noticeLogger.addAppender(appender);
    }

    @AfterEach
    void tearDown() {
        noticeLogger.detachAppender(appender);
        noticeLogger.setLevel(originalLevel);
    }

    @Test
    void telegramIoErrorKeepsTheCauseButNotTheToken() {
        NoticeReceiver receiver = receiver((byte) 7);
        receiver.setTgBotToken(TELEGRAM_TOKEN);
        receiver.setTgUserId("10001");
        // RestTemplate quotes the request URL, which holds the bot token, in its I/O error message
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(TelegramBotAlertNotifyHandlerImpl.TelegramBotNotifyResponse.class)))
                .thenThrow(new ResourceAccessException("I/O error on POST request for \"https://api.telegram.org/bot"
                        + TELEGRAM_TOKEN + "/sendMessage\": Connect timed out"));

        String error = sendTest(receiver);

        assertTrue(error.contains("Connect timed out"), error);
        assertNoSecret(error, TELEGRAM_TOKEN);
    }

    @Test
    void telegramProviderErrorKeepsTheErrorCodeButNotTheToken() {
        NoticeReceiver receiver = receiver((byte) 7);
        receiver.setTgBotToken(TELEGRAM_TOKEN);
        receiver.setTgUserId("10001");
        TelegramBotAlertNotifyHandlerImpl.TelegramBotNotifyResponse response =
                new TelegramBotAlertNotifyHandlerImpl.TelegramBotNotifyResponse();
        response.setOk(false);
        response.setErrorCode(401);
        response.setDescription("Unauthorized: bot " + TELEGRAM_TOKEN + " is not valid");
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(TelegramBotAlertNotifyHandlerImpl.TelegramBotNotifyResponse.class)))
                .thenReturn(ResponseEntity.ok(response));

        String error = sendTest(receiver);

        assertTrue(error.contains("Unauthorized"), error);
        assertTrue(logText().contains("error_code: 401"), logText());
        assertNoSecret(error, TELEGRAM_TOKEN);
    }

    @Test
    void slackProviderErrorKeepsTheErrorButNotTheWebhookUrl() {
        NoticeReceiver receiver = receiver((byte) 8);
        receiver.setSlackWebHookUrl(SLACK_WEBHOOK_URL);
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class), eq(String.class)))
                .thenReturn(ResponseEntity.ok("invalid_payload for " + SLACK_WEBHOOK_URL));

        String error = sendTest(receiver);

        assertTrue(error.contains("invalid_payload"), error);
        assertTrue(logText().contains("invalid_payload"), logText());
        assertNoSecret(error, SLACK_WEBHOOK_URL);
    }

    @Test
    void slackHttpErrorKeepsTheStatusButNotTheWebhookUrl() {
        NoticeReceiver receiver = receiver((byte) 8);
        receiver.setSlackWebHookUrl(SLACK_WEBHOOK_URL);
        String body = "no_service " + SLACK_WEBHOOK_URL;
        // the message RestTemplate's default error handler builds: status, reason and the response body
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class), eq(String.class)))
                .thenThrow(HttpClientErrorException.create("404 Not Found: \"" + body + "\"", HttpStatus.NOT_FOUND,
                        "Not Found", HttpHeaders.EMPTY, body.getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8));

        String error = sendTest(receiver);

        assertTrue(error.contains("404 Not Found"), error);
        assertTrue(error.contains("no_service"), error);
        assertNoSecret(error, SLACK_WEBHOOK_URL);
    }

    @Test
    void discordProviderErrorKeepsTheErrorCodeButNotTheToken() {
        NoticeReceiver receiver = receiver((byte) 9);
        receiver.setDiscordChannelId("123456789012345678");
        receiver.setDiscordBotToken(DISCORD_TOKEN);
        DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO response =
                new DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO();
        response.setCode(50001);
        response.setMessage("Missing Access for Bot " + DISCORD_TOKEN);
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(DiscordBotAlertNotifyHandlerImpl.DiscordResponseDTO.class)))
                .thenReturn(ResponseEntity.ok(response));

        String error = sendTest(receiver);

        assertTrue(error.contains("Missing Access"), error);
        assertTrue(logText().contains("50001"), logText());
        assertNoSecret(error, DISCORD_TOKEN);
    }

    @Test
    void ntfyUnexpectedStatusKeepsTheStatusButNotTheToken() {
        NoticeReceiver receiver = receiver((byte) 15);
        receiver.setNtfyServerUrl("https://ntfy.example.com");
        receiver.setNtfyTopic("alerts");
        receiver.setNtfyToken(NTFY_TOKEN);
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class), eq(String.class)))
                .thenReturn(new ResponseEntity<>("token " + NTFY_TOKEN + " is not allowed to publish",
                        HttpStatus.ACCEPTED));

        String error = sendTest(receiver);

        assertTrue(error.contains("202"), error);
        assertTrue(logText().contains("is not allowed to publish"), logText());
        assertNoSecret(error, NTFY_TOKEN);
    }

    @Test
    void barkProviderErrorKeepsTheErrorButNotTheDeviceKey() {
        BarkAlertNotifyHandlerImpl.BarkPushResp response = new BarkAlertNotifyHandlerImpl.BarkPushResp();
        response.setCode(400);
        response.setMessage("failed to get [" + BARK_DEVICE_KEY + "] device token from database");
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenReturn(ResponseEntity.ok(response));

        String error = sendTest(barkReceiver("https://bark.example.com"));

        assertTrue(error.contains("400"), error);
        assertTrue(error.contains("device token from database"), error);
        assertNoSecret(error, BARK_DEVICE_KEY);
    }

    @Test
    void barkHttpErrorKeepsTheStatusButNotTheDeviceKey() {
        String body = "{\"code\":400,\"message\":\"failed to get [" + BARK_DEVICE_KEY + "] device token from database\"}";
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenThrow(HttpClientErrorException.create("400 Bad Request: \"" + body + "\"", HttpStatus.BAD_REQUEST,
                        "Bad Request", HttpHeaders.EMPTY, body.getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8));

        String error = sendTest(barkReceiver("https://bark.example.com"));

        assertTrue(error.contains("400 Bad Request"), error);
        assertNoSecret(error, BARK_DEVICE_KEY);
    }

    @Test
    void barkUnexpectedStatusKeepsTheStatusButNotTheDeviceKeyInTheServerUrl() {
        when(notificationRestTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(BarkAlertNotifyHandlerImpl.BarkPushResp.class)))
                .thenReturn(new ResponseEntity<>(HttpStatus.ACCEPTED));

        String error = sendTest(barkReceiver("https://bark.example.com/" + BARK_DEVICE_KEY));

        assertTrue(error.contains("202"), error);
        assertTrue(logText().contains("failed with status 202"), logText());
        assertNoSecret(error, BARK_DEVICE_KEY);
    }

    @Test
    void wpushProviderErrorKeepsTheErrorButNotTheApiKey() {
        NoticeReceiver receiver = receiver((byte) 16);
        receiver.setWpushToken(WPUSH_TOKEN);
        CommonRobotNotifyResp response = new CommonRobotNotifyResp();
        response.setCode(401);
        response.setMsg("apikey " + WPUSH_TOKEN + " is invalid");
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class), eq(CommonRobotNotifyResp.class)))
                .thenReturn(ResponseEntity.ok(response));

        String error = sendTest(receiver);

        assertTrue(error.contains("is invalid"), error);
        assertTrue(logText().contains("is invalid"), logText());
        assertNoSecret(error, WPUSH_TOKEN);
    }

    @Test
    void weComAppProviderErrorKeepsTheErrorCodeButNotTheSecret() {
        NoticeReceiver receiver = receiver((byte) 10);
        receiver.setCorpId("ww0synthcorp");
        receiver.setAgentId(1000002);
        receiver.setAppSecret(WECOM_APP_SECRET);
        when(restTemplate.getForEntity(anyString(), eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(ResponseEntity.ok(new WeComAppAlertNotifyHandlerImpl.WeChatAppReq(0, "ok", "synth-access")));
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(WeComAppAlertNotifyHandlerImpl.WeChatAppReq.class)))
                .thenReturn(ResponseEntity.ok(new WeComAppAlertNotifyHandlerImpl.WeChatAppReq(40001,
                        "invalid credential, corpsecret " + WECOM_APP_SECRET, null)));

        String error = sendTest(receiver);

        assertTrue(error.contains("invalid credential"), error);
        assertTrue(logText().contains("invalid credential"), logText());
        assertNoSecret(error, WECOM_APP_SECRET);
    }

    @Test
    void feiShuAppProviderErrorKeepsTheErrorCodeButNotTheSecret() {
        NoticeReceiver receiver = receiver((byte) 14);
        receiver.setAppId("cli_synthfeishu");
        receiver.setAppSecret(FEISHU_APP_SECRET);
        FeiShuAppAlertNotifyHandlerImpl.FeiShuAppAccessTokenResponse response =
                new FeiShuAppAlertNotifyHandlerImpl.FeiShuAppAccessTokenResponse();
        response.setCode(10014);
        response.setMsg("app secret invalid: " + FEISHU_APP_SECRET);
        when(restTemplate.exchange(anyString(), eq(HttpMethod.POST), any(HttpEntity.class),
                eq(FeiShuAppAlertNotifyHandlerImpl.FeiShuAppAccessTokenResponse.class)))
                .thenReturn(ResponseEntity.ok(response));

        String error = sendTest(receiver);

        assertTrue(error.contains("app secret invalid"), error);
        assertTrue(logText().contains("code 10014"), logText());
        assertNoSecret(error, FEISHU_APP_SECRET);
    }

    @Test
    void dispatchedAlertLogKeepsTheCauseButNotTheToken() {
        NoticeReceiver receiver = receiver((byte) 7);
        receiver.setTgBotToken(TELEGRAM_TOKEN);
        receiver.setTgUserId("10001");
        when(alertStoreHandler.store(alert)).thenReturn(alert);
        when(noticeConfigService.getReceiverFilterRule(alert)).thenReturn(Collections.singletonList(
                NoticeRule.builder().receiverId(Collections.singletonList(1L)).templateId(1L).build()));
        when(noticeConfigService.getReceiverById(1L)).thenReturn(receiver);
        when(noticeConfigService.getOneTemplateById(1L)).thenReturn(template);
        doAnswer(invocation -> {
            Runnable task = invocation.getArgument(1);
            task.run();
            return null;
        }).when(workerPool).executeNotify(anyByte(), any(Runnable.class));
        when(restTemplate.postForEntity(anyString(), any(HttpEntity.class),
                eq(TelegramBotAlertNotifyHandlerImpl.TelegramBotNotifyResponse.class)))
                .thenThrow(new ResourceAccessException("I/O error on POST request for \"https://api.telegram.org/bot"
                        + TELEGRAM_TOKEN + "/sendMessage\": Connect timed out"));

        dispatch.dispatchAlarm(alert);

        assertTrue(logText().contains("DispatchTask sendNoticeMsg error"), logText());
        assertTrue(logText().contains("Connect timed out"), logText());
        assertNoSecret("", TELEGRAM_TOKEN);
    }

    private NoticeReceiver receiver(byte type) {
        return NoticeReceiver.builder().id(1L).name("synthetic-receiver").type(type).build();
    }

    /**
     * Send the way the test-send api does and return the error it would see.
     */
    private NoticeReceiver barkReceiver(String serverUrl) {
        NoticeReceiver receiver = receiver((byte) 18);
        receiver.setBarkServerUrl(serverUrl);
        receiver.setBarkDeviceKey(BARK_DEVICE_KEY);
        return receiver;
    }

    private String sendTest(NoticeReceiver receiver) {
        AlertNoticeException exception = assertThrows(AlertNoticeException.class,
                () -> dispatch.sendNoticeMsg(receiver, null, alert));
        return exception.getMessage();
    }

    /**
     * Every captured log line, with the message of each exception in its cause chain.
     */
    private String logText() {
        StringBuilder text = new StringBuilder();
        for (ILoggingEvent event : appender.list) {
            text.append(event.getFormattedMessage()).append('\n');
            for (IThrowableProxy proxy = event.getThrowableProxy(); proxy != null; proxy = proxy.getCause()) {
                text.append(proxy.getMessage()).append('\n');
            }
        }
        return text.toString();
    }

    private void assertNoSecret(String error, String secret) {
        assertFalse(error.contains(secret), "secret in error: " + error);
        assertFalse(logText().contains(secret), "secret in log: " + logText());
    }
}
