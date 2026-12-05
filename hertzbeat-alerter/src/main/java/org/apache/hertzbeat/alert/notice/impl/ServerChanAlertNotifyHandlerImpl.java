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

import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Send alarm information through Server
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ServerChanAlertNotifyHandlerImpl extends AbstractAlertNotifyHandlerImpl {

    private static final String DEFAULT_SERVER_CHAN_WEBHOOK_URL = "https://sctapi.ftqq.com/%s.send";
    private static final String DEFAULT_SERVER_CHAN_3_WEBHOOK_URL = "https://%s.push.ft07.com/send/%s.send";
    private static final String DEFAULT_SERVER_CHAN_MAX_WEBHOOK_URL = "https://%s.max.ft07.com/%s.send";
    private static final String SCX_PREFIX = "scx-";
    private static final String SCTP_PREFIX = "sctp";
    private static final Pattern SCX_SEND_KEY_PATTERN = Pattern.compile("^scx-([1-9][0-9]{0,19})-(.+)$");
    private static final Pattern SCTP_SEND_KEY_PATTERN = Pattern.compile("^sctp(\\d+)t");
    private static final Pattern SAFE_SEND_KEY_PATTERN = Pattern.compile("^[a-zA-Z0-9._-]+$");
    private static final Set<String> ALLOWED_STATIC_HOSTS = Set.of(
            "api.serverchan.com",
            "serverchan.example.com",
            "sctapi.ftqq.com"
    );
    private static final Pattern ALLOWED_MAX_HOST_PATTERN = Pattern.compile("^[1-9][0-9]{0,19}\\.max\\.ft07\\.com$");
    private static final Pattern ALLOWED_SC3_HOST_PATTERN = Pattern.compile("^[0-9]+\\.push\\.ft07\\.com$");

    /**
     * Send alarm notification
     *
     * @param receiver Notification configuration information
     * @param alert    Alarm information
     * @throws AlertNoticeException when send receiver error
     */
    @Override
    public void send(NoticeReceiver receiver, NoticeTemplate noticeTemplate, GroupAlert alert) throws AlertNoticeException {
        String sendKey = "";
        try {
            sendKey = receiver != null && receiver.getServerChanToken() != null
                    ? receiver.getServerChanToken().trim() : "";
            String webHookUrl = resolveWebhookUrl(sendKey);
            validateWebhookUrl(webHookUrl);

            ServerChanAlertNotifyHandlerImpl.ServerChanWebHookDto serverChanWebHookDto = new ServerChanAlertNotifyHandlerImpl.ServerChanWebHookDto();
            serverChanWebHookDto.setTitle(bundle.getString("alerter.notify.title"));
            serverChanWebHookDto.setDesp(renderContent(noticeTemplate, alert));
            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<ServerChanAlertNotifyHandlerImpl.ServerChanWebHookDto> httpEntity = new HttpEntity<>(serverChanWebHookDto, headers);

            ResponseEntity<CommonRobotNotifyResp> responseEntity = restTemplate.postForEntity(webHookUrl,
                    httpEntity, CommonRobotNotifyResp.class);
            if (responseEntity.getStatusCode() == HttpStatus.OK) {
                CommonRobotNotifyResp body = responseEntity.getBody();
                if (body == null || body.getCode() == null) {
                    throw new AlertNoticeException("Invalid ServerChan response: missing code");
                }
                if (body.getCode() != 0) {
                    throw new AlertNoticeException("ServerChan response code " + body.getCode());
                }
                log.debug("Send ServerChan webhook success");
            } else {
                log.warn("Send ServerChan webhook failed with status {}", responseEntity.getStatusCode());
                throw new AlertNoticeException("Http StatusCode " + responseEntity.getStatusCode());
            }
        } catch (Exception e) {
            throw new AlertNoticeException("[ServerChan Notify Error] " + sanitizeErrorMessage(e.getMessage(), sendKey));
        }
    }

    private String resolveWebhookUrl(String sendKey) {
        if (sendKey.isEmpty()) {
            throw new AlertNoticeException("Invalid ServerChan SendKey: token must not be blank");
        }
        if (sendKey.startsWith(SCX_PREFIX)) {
            Matcher matcher = SCX_SEND_KEY_PATTERN.matcher(sendKey);
            if (!matcher.matches() || !isSafeSendKey(sendKey)) {
                throw new AlertNoticeException("Invalid ServerChan Max SendKey format");
            }
            String uid = matcher.group(1);
            String template = resolveTemplate(
                    alerterProperties != null ? alerterProperties.getServerChanMaxWebhookUrl() : null,
                    DEFAULT_SERVER_CHAN_MAX_WEBHOOK_URL);
            return String.format(template, uid, sendKey);
        }
        if (sendKey.startsWith(SCTP_PREFIX)) {
            Matcher matcher = SCTP_SEND_KEY_PATTERN.matcher(sendKey);
            if (!matcher.find() || !isSafeSendKey(sendKey)) {
                throw new AlertNoticeException("Invalid ServerChan3 SendKey format");
            }
            String uid = matcher.group(1);
            String template = resolveTemplate(
                    alerterProperties != null ? alerterProperties.getServerChan3WebhookUrl() : null,
                    DEFAULT_SERVER_CHAN_3_WEBHOOK_URL);
            return String.format(template, uid, sendKey);
        }
        String sanitizedToken = sendKey.replaceAll("[^a-zA-Z0-9_-]", "");
        if (sanitizedToken.isEmpty()) {
            throw new AlertNoticeException("Invalid ServerChan SendKey format");
        }
        String template = resolveTemplate(
                alerterProperties != null ? alerterProperties.getServerChanWebhookUrl() : null,
                DEFAULT_SERVER_CHAN_WEBHOOK_URL);
        return String.format(template, sanitizedToken);
    }

    private boolean isSafeSendKey(String sendKey) {
        return SAFE_SEND_KEY_PATTERN.matcher(sendKey).matches() && !sendKey.contains("..");
    }

    private String resolveTemplate(String configuredTemplate, String defaultTemplate) {
        return configuredTemplate != null && !configuredTemplate.isBlank()
                ? configuredTemplate : defaultTemplate;
    }

    private void validateWebhookUrl(String webHookUrl) {
        URI uri;
        try {
            uri = URI.create(webHookUrl);
        } catch (IllegalArgumentException e) {
            throw new AlertNoticeException("Invalid ServerChan webhook URL");
        }
        String scheme = uri.getScheme();
        String host = uri.getHost();
        int port = uri.getPort();
        if (scheme == null || !"https".equalsIgnoreCase(scheme)
                || host == null || uri.getUserInfo() != null
                || (port != -1 && port != 443)) {
            throw new AlertNoticeException("Invalid ServerChan webhook URL");
        }
        String normalizedHost = host.toLowerCase(Locale.ROOT);
        boolean allowed = ALLOWED_STATIC_HOSTS.contains(normalizedHost)
                || ALLOWED_MAX_HOST_PATTERN.matcher(normalizedHost).matches()
                || ALLOWED_SC3_HOST_PATTERN.matcher(normalizedHost).matches();
        if (!allowed) {
            throw new AlertNoticeException("Invalid ServerChan webhook URL");
        }
    }

    private String sanitizeErrorMessage(String message, String sendKey) {
        if (message == null) {
            return "Unknown error";
        }
        if (sendKey != null && !sendKey.isEmpty()) {
            return message.replace(sendKey, "***");
        }
        return message;
    }

    /**
     * notification type
     *
     * @return notification type
     */
    @Override
    public byte type() {
        return 12;
    }

    @Data
    protected static class ServerChanWebHookDto {
        private static final String MARKDOWN = "markdown";

        /**
         * title
         */
        private String title;

        /**
         * markdown message content
         */
        private String desp;

    }

}
