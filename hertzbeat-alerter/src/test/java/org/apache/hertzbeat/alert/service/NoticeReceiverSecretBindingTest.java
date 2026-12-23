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

package org.apache.hertzbeat.alert.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.params.provider.Arguments.arguments;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.LinkedHashSet;
import java.util.Optional;
import java.util.Set;
import java.util.function.BiConsumer;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Stream;
import org.apache.hertzbeat.alert.dao.NoticeReceiverDao;
import org.apache.hertzbeat.alert.dao.NoticeRuleDao;
import org.apache.hertzbeat.alert.dao.NoticeTemplateDao;
import org.apache.hertzbeat.alert.dto.NoticeReceiverOptions;
import org.apache.hertzbeat.alert.dto.NoticeReceiverRequest;
import org.apache.hertzbeat.alert.notice.AlertNoticeDispatch;
import org.apache.hertzbeat.alert.service.impl.NoticeConfigServiceImpl;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

/**
 * Reuse of stored secrets through the typed receiver contract, for saved edits and test messages.
 * The mapper and {@link NoticeConfigServiceImpl} are real; the repositories and the notification
 * sender are mocked, and the receiver repository keeps the saved receiver. All secrets are synthetic.
 */
@ExtendWith(MockitoExtension.class)
class NoticeReceiverSecretBindingTest {

    private static final long ID = 7L;
    private static final byte WEBHOOK = 2;
    private static final byte DINGTALK_ROBOT = 5;
    private static final byte FEISHU_ROBOT = 6;
    private static final byte TELEGRAM = 7;
    private static final byte DISCORD = 9;
    private static final byte FEISHU_APP = 14;
    private static final byte NTFY = 15;
    private static final byte BARK = 18;
    private static final String STORED_SECRET = "synthetic-stored-secret";
    private static final String NEW_SECRET = "synthetic-new-secret";
    private static final String OTHER_URL = "https://other.example.com/alert";

    @Mock
    private NoticeReceiverDao noticeReceiverDao;

    @Mock
    private NoticeRuleDao noticeRuleDao;

    @Mock
    private NoticeTemplateDao noticeTemplateDao;

    @Mock
    private AlertNoticeDispatch dispatcherAlarm;

    @InjectMocks
    private NoticeConfigServiceImpl noticeConfigService;

    private final NoticeReceiverContractMapper mapper = new NoticeReceiverContractMapper();
    private NoticeReceiverContractService service;
    private NoticeReceiver stored;

    @BeforeEach
    void setUp() {
        service = new NoticeReceiverContractService(noticeConfigService, mapper);
        lenient().when(noticeReceiverDao.findById(ID)).thenAnswer(invocation -> Optional.of(stored));
        lenient().when(noticeReceiverDao.save(any(NoticeReceiver.class))).thenAnswer(invocation -> {
            stored = invocation.getArgument(0);
            return stored;
        });
        lenient().when(dispatcherAlarm.sendNoticeMsg(any(NoticeReceiver.class), isNull(), any(GroupAlert.class)))
                .thenReturn(true);
    }

    static Stream<Arguments> boundDestinations() {
        return Stream.of(
                bound("webhook URL", webhook("Bearer"), options -> options.setHookUrl(OTHER_URL),
                        NoticeReceiverOptions::setHookAuthToken, NoticeReceiver::getHookAuthToken),
                bound("webhook authentication type", webhook("Bearer"), options -> options.setHookAuthType("Basic"),
                        NoticeReceiverOptions::setHookAuthToken, NoticeReceiver::getHookAuthToken),
                bound("Telegram chat", telegram(), options -> options.setTgUserId("other-chat"),
                        NoticeReceiverOptions::setTgBotToken, NoticeReceiver::getTgBotToken),
                bound("Telegram message thread", telegram(), options -> options.setTgMessageThreadId("2"),
                        NoticeReceiverOptions::setTgBotToken, NoticeReceiver::getTgBotToken),
                bound("Discord channel", discord(), options -> options.setDiscordChannelId("other-channel"),
                        NoticeReceiverOptions::setDiscordBotToken, NoticeReceiver::getDiscordBotToken),
                bound("ntfy server URL", ntfy("https://ntfy.example.com"), options -> options.setNtfyServerUrl(OTHER_URL),
                        NoticeReceiverOptions::setNtfyToken, NoticeReceiver::getNtfyToken),
                bound("ntfy topic", ntfy("https://ntfy.example.com"), options -> options.setNtfyTopic("other-topic"),
                        NoticeReceiverOptions::setNtfyToken, NoticeReceiver::getNtfyToken),
                bound("Bark server URL", bark(), options -> options.setBarkServerUrl(OTHER_URL),
                        NoticeReceiverOptions::setBarkDeviceKey, NoticeReceiver::getBarkDeviceKey),
                // a blank server URL sends to the default Bark server, which is another destination
                bound("Bark server URL", bark(), options -> options.setBarkServerUrl(""),
                        NoticeReceiverOptions::setBarkDeviceKey, NoticeReceiver::getBarkDeviceKey));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("boundDestinations")
    void changedDestinationNeedsTheSecretAgain(
            String name, NoticeReceiver receiver, Consumer<NoticeReceiverOptions> change,
            BiConsumer<NoticeReceiverOptions, String> setSecret, Function<NoticeReceiver, String> getSecret) {
        stored = receiver;
        NoticeReceiverRequest request = editOf(receiver);
        change.accept(request.getOptions());

        assertRejected(request, name);

        setSecret.accept(request.getOptions(), NEW_SECRET);

        assertEquals(NEW_SECRET, getSecret.apply(testAndCapture(request)));
        service.update(request);
        assertEquals(NEW_SECRET, getSecret.apply(stored));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("boundDestinations")
    void unchangedDestinationReusesTheStoredSecret(
            String name, NoticeReceiver receiver, Consumer<NoticeReceiverOptions> change,
            BiConsumer<NoticeReceiverOptions, String> setSecret, Function<NoticeReceiver, String> getSecret) {
        stored = receiver;
        NoticeReceiverRequest request = editOf(receiver);
        request.setName("renamed");

        assertEquals(STORED_SECRET, getSecret.apply(testAndCapture(request)));
        service.update(request);
        assertEquals("renamed", stored.getName());
        assertEquals(STORED_SECRET, getSecret.apply(stored));
    }

    @Test
    void rejectedEditCannotMoveTheSecretBeforeTheNextTest() {
        stored = webhook("Bearer");
        NoticeReceiverRequest moved = editOf(stored);
        moved.getOptions().setHookUrl(OTHER_URL);

        assertThrows(IllegalArgumentException.class, () -> service.update(moved));
        NoticeReceiver sent = testAndCapture(editOf(stored));

        assertEquals("https://hook.example.com/alert", sent.getHookUrl());
        assertEquals(STORED_SECRET, sent.getHookAuthToken());
    }

    @Test
    void webhookWithoutAuthenticationMayChangeUrlButNeedsTheTokenToEnableIt() {
        stored = webhook("Bearer");
        NoticeReceiverRequest withoutAuth = editOf(stored);
        withoutAuth.getOptions().setHookAuthType("None");
        withoutAuth.getOptions().setHookUrl(OTHER_URL);
        service.update(withoutAuth);
        assertEquals(OTHER_URL, stored.getHookUrl());

        NoticeReceiverRequest withAuth = editOf(stored);
        withAuth.getOptions().setHookAuthType("Bearer");

        assertRejected(withAuth, "webhook authentication type");
    }

    @Test
    void ntfyWithoutReusedTokenMayChangeDestination() {
        stored = ntfy("https://ntfy.example.com");
        NoticeReceiverRequest cleared = editOf(stored);
        cleared.getOptions().setNtfyServerUrl(OTHER_URL);
        cleared.getOptions().setClearSecrets(new LinkedHashSet<>(Set.of("ntfyToken")));
        service.update(cleared);
        assertNull(stored.getNtfyToken());

        NoticeReceiverRequest moved = editOf(stored);
        moved.getOptions().setNtfyTopic("other-topic");
        service.update(moved);

        assertEquals(OTHER_URL, stored.getNtfyServerUrl());
        assertEquals("other-topic", stored.getNtfyTopic());
    }

    @Test
    void blankNtfyServerMatchesAnUnsetStoredServer() {
        stored = ntfy(null);
        NoticeReceiverRequest request = editOf(stored);
        request.getOptions().setNtfyServerUrl("");

        assertEquals(STORED_SECRET, testAndCapture(request).getNtfyToken());
    }

    @Test
    void changedTypeDoesNotCarryStoredSecrets() {
        stored = NoticeReceiver.builder().id(ID).name("receiver").type(DINGTALK_ROBOT).accessToken(STORED_SECRET).build();
        assertRejected(request(FEISHU_ROBOT, new NoticeReceiverOptions()), "accessToken");
    }

    @Test
    void changedTypeDoesNotReuseAnOptionalStoredSecret() {
        stored = NoticeReceiver.builder().id(ID).name("receiver").type(FEISHU_APP).appId("app").appSecret(STORED_SECRET)
                .larkReceiveType((byte) 3).build();
        NoticeReceiverOptions options = new NoticeReceiverOptions();
        options.setAccessToken(NEW_SECRET);
        service.update(request(DINGTALK_ROBOT, options));

        // DingTalk's signing secret is optional and must not become the FeiShu app secret
        assertEquals(NEW_SECRET, stored.getAccessToken());
        assertNull(stored.getAppSecret());
    }

    @Test
    void maskIsNotAcceptedAsTheSecretAgain() {
        // the mask of a short secret is the bare placeholder, so it can be submitted without knowing the secret
        stored = webhook("Bearer");
        stored.setHookAuthToken("short");
        NoticeReceiverRequest request = editOf(stored);
        request.getOptions().setHookUrl(OTHER_URL);
        request.getOptions().setHookAuthToken("******");

        assertRejected(request, "masked value");
    }

    private void assertRejected(NoticeReceiverRequest request, String expectedMessagePart) {
        NoticeReceiver before = stored;

        IllegalArgumentException test = assertThrows(IllegalArgumentException.class, () -> service.sendTest(request));
        IllegalArgumentException save = assertThrows(IllegalArgumentException.class, () -> service.update(request));

        assertTrue(test.getMessage().contains(expectedMessagePart), test.getMessage());
        assertTrue(save.getMessage().contains(expectedMessagePart), save.getMessage());
        verifyNoInteractions(dispatcherAlarm);
        assertSame(before, stored);
    }

    private NoticeReceiver testAndCapture(NoticeReceiverRequest request) {
        assertTrue(service.sendTest(request));
        ArgumentCaptor<NoticeReceiver> captor = ArgumentCaptor.forClass(NoticeReceiver.class);
        verify(dispatcherAlarm).sendNoticeMsg(captor.capture(), isNull(), any(GroupAlert.class));
        return captor.getValue();
    }

    /** The request a client builds from the receiver it read, which never contains secret values. */
    private NoticeReceiverRequest editOf(NoticeReceiver receiver) {
        NoticeReceiverOptions options = mapper.toResponse(receiver).options();
        options.setClearSecrets(new LinkedHashSet<>());
        return request(receiver.getType(), options);
    }

    private static NoticeReceiverRequest request(byte type, NoticeReceiverOptions options) {
        NoticeReceiverRequest request = new NoticeReceiverRequest();
        request.setId(ID);
        request.setName("receiver");
        request.setType(type);
        request.setOptions(options);
        return request;
    }

    private static Arguments bound(
            String name, NoticeReceiver receiver, Consumer<NoticeReceiverOptions> change,
            BiConsumer<NoticeReceiverOptions, String> setSecret, Function<NoticeReceiver, String> getSecret) {
        return arguments(name, receiver, change, setSecret, getSecret);
    }

    private static NoticeReceiver webhook(String authType) {
        return NoticeReceiver.builder().id(ID).name("receiver").type(WEBHOOK)
                .hookUrl("https://hook.example.com/alert").hookAuthType(authType).hookAuthToken(STORED_SECRET).build();
    }

    private static NoticeReceiver telegram() {
        return NoticeReceiver.builder().id(ID).name("receiver").type(TELEGRAM)
                .tgBotToken(STORED_SECRET).tgUserId("chat").tgMessageThreadId("1").build();
    }

    private static NoticeReceiver discord() {
        return NoticeReceiver.builder().id(ID).name("receiver").type(DISCORD)
                .discordBotToken(STORED_SECRET).discordChannelId("channel").build();
    }

    private static NoticeReceiver ntfy(String serverUrl) {
        return NoticeReceiver.builder().id(ID).name("receiver").type(NTFY)
                .ntfyServerUrl(serverUrl).ntfyTopic("alerts").ntfyToken(STORED_SECRET).build();
    }

    private static NoticeReceiver bark() {
        return NoticeReceiver.builder().id(ID).name("receiver").type(BARK)
                .barkServerUrl("https://bark.example.com").barkDeviceKey(STORED_SECRET).build();
    }
}
