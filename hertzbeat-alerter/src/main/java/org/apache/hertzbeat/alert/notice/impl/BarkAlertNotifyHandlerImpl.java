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

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.annotation.Resource;
import java.util.Map;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.apache.commons.lang3.StringUtils;
import org.apache.hertzbeat.alert.notice.AlertNoticeException;
import org.apache.hertzbeat.common.entity.alerter.GroupAlert;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.apache.hertzbeat.common.entity.alerter.NoticeTemplate;
import org.apache.hertzbeat.common.util.InternalUrlValidator;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestTemplate;

/**
 * Send alert notification through Bark, an iOS push notification app.
 * The device key travels in the JSON body instead of the URL path, so it stays out of request logs.
 *
 * @see <a href="https://bark.day.app/#/tutorial">Bark tutorial</a>
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class BarkAlertNotifyHandlerImpl extends AbstractAlertNotifyHandlerImpl {

    private static final String PUSH_PATH = "/push";
    private static final String NOTIFY_GROUP = "HertzBeat";
    private static final String STATUS_FIRING = "firing";
    private static final String SEVERITY_EMERGENCY = "emergency";
    private static final String SEVERITY_CRITICAL = "critical";
    private static final String LEVEL_TIME_SENSITIVE = "timeSensitive";
    private static final String LEVEL_ACTIVE = "active";
    private static final String LEVEL_PASSIVE = "passive";
    private static final int BARK_SUCCESS_CODE = 200;
    private static final String DEVICE_KEY_MASK = "******";

    /**
     * RestTemplate that never follows redirects: URL validation only covers the
     * initial request, so following redirects could bypass the SSRF guard.
     */
    @Resource(name = "notificationRestTemplate")
    private RestTemplate notificationRestTemplate;

    @Override
    public void send(NoticeReceiver receiver, NoticeTemplate noticeTemplate, GroupAlert alert) throws AlertNoticeException {
        try {
            BarkPushDto barkPushDto = new BarkPushDto();
            barkPushDto.setDeviceKey(receiver.getBarkDeviceKey());
            barkPushDto.setTitle(bundle.getString("alerter.notify.title"));
            barkPushDto.setBody(renderContent(noticeTemplate, alert));
            barkPushDto.setGroup(NOTIFY_GROUP);
            barkPushDto.setLevel(mapLevel(alert));
            if (alerterProperties != null && StringUtils.isNotBlank(alerterProperties.getConsoleUrl())) {
                barkPushDto.setUrl(alerterProperties.getConsoleUrl());
            }

            HttpHeaders headers = new HttpHeaders();
            headers.setContentType(MediaType.APPLICATION_JSON);
            HttpEntity<BarkPushDto> httpEntity = new HttpEntity<>(barkPushDto, headers);
            String url = buildPushUrl(receiver);
            // SSRF hardening: reject loopback / link-local / private / ULA / reserved addresses,
            // unless the host is explicitly allowlisted by the administrator
            try {
                InternalUrlValidator.validate(url, alerterProperties.getInternalUrlAllowlist());
            } catch (IllegalArgumentException e) {
                throw new AlertNoticeException("Bark server URL rejected: " + e.getMessage());
            }
            ResponseEntity<BarkPushResp> responseEntity = notificationRestTemplate.postForEntity(url, httpEntity, BarkPushResp.class);
            if (responseEntity.getStatusCode() != HttpStatus.OK) {
                log.warn("Send Bark notification to {} failed with status {}", url, responseEntity.getStatusCode());
                throw new AlertNoticeException("Http StatusCode " + responseEntity.getStatusCode());
            }
            BarkPushResp body = responseEntity.getBody();
            if (body == null || body.getCode() == null) {
                throw new AlertNoticeException("Invalid Bark response: missing code");
            }
            if (body.getCode() != BARK_SUCCESS_CODE) {
                throw new AlertNoticeException("Bark response code " + body.getCode() + ", message "
                        + maskDeviceKey(body.getMessage(), receiver.getBarkDeviceKey()));
            }
            log.debug("Send Bark notification to {} success", url);
        } catch (Exception e) {
            String deviceKey = receiver == null ? null : receiver.getBarkDeviceKey();
            throw new AlertNoticeException("[Bark Notify Error] " + maskDeviceKey(e.getMessage(), deviceKey));
        }
    }

    @Override
    public byte type() {
        return 18;
    }

    /**
     * Build the Bark push URL from receiver configuration, falling back to the default server.
     */
    private String buildPushUrl(NoticeReceiver receiver) {
        String serverUrl = receiver.getBarkServerUrl();
        if (StringUtils.isBlank(serverUrl)) {
            serverUrl = alerterProperties.getBarkDefaultServerUrl();
        }
        serverUrl = serverUrl.trim();
        while (serverUrl.endsWith("/")) {
            serverUrl = serverUrl.substring(0, serverUrl.length() - 1);
        }
        return serverUrl + PUSH_PATH;
    }

    /**
     * Map alert status and severity to the Bark interruption level.
     * <ul>
     *   <li>timeSensitive - emergency or critical severity while firing</li>
     *   <li>active - any other severity while firing</li>
     *   <li>passive - alerts that are no longer firing</li>
     * </ul>
     */
    protected String mapLevel(GroupAlert alert) {
        if (!STATUS_FIRING.equalsIgnoreCase(alert.getStatus())) {
            return LEVEL_PASSIVE;
        }
        String severity = extractSeverity(alert);
        if (SEVERITY_EMERGENCY.equalsIgnoreCase(severity) || SEVERITY_CRITICAL.equalsIgnoreCase(severity)) {
            return LEVEL_TIME_SENSITIVE;
        }
        return LEVEL_ACTIVE;
    }

    private String extractSeverity(GroupAlert alert) {
        Map<String, String> commonLabels = alert.getCommonLabels();
        return commonLabels == null ? null : commonLabels.get("severity");
    }

    private String maskDeviceKey(String message, String deviceKey) {
        if (StringUtils.isEmpty(message) || StringUtils.isEmpty(deviceKey)) {
            return message;
        }
        return StringUtils.replace(message, deviceKey, DEVICE_KEY_MASK);
    }

    /**
     * Bark push request body
     */
    @Data
    @JsonInclude(JsonInclude.Include.NON_NULL)
    protected static class BarkPushDto {

        @JsonProperty("device_key")
        private String deviceKey;

        private String title;

        private String body;

        private String group;

        private String level;

        private String url;
    }

    /**
     * Bark push response body
     */
    @Data
    @JsonIgnoreProperties(ignoreUnknown = true)
    protected static class BarkPushResp {

        private Integer code;

        private String message;
    }
}
