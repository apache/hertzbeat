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

package org.apache.hertzbeat.alert;

import java.util.ArrayList;
import java.util.List;
import lombok.Getter;
import lombok.Setter;
import org.apache.hertzbeat.common.config.BaseKafkaProperties;
import org.apache.hertzbeat.common.constants.ConfigConstants;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.stereotype.Component;

/**
 * alerter prop config
 */

@Getter
@Setter
@Component
@ConfigurationProperties(prefix =
        ConfigConstants.FunctionModuleConstants.ALERTER)
public class AlerterProperties {

    /**
     * Alarm content console link
     */
    private String consoleUrl = "https://console.tancloud.io";

    /**
     * WeWork webhook url
     */
    private String weWorkWebhookUrl = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=";

    /**
     * DingDing talk webhook url
     */
    private String dingTalkWebhookUrl = "https://oapi.dingtalk.com/robot/send?access_token=";

    /**
     * FlyBook webhook url
     */
    private String flyBookWebhookUrl = "https://open.feishu.cn/open-apis/bot/v2/hook/";

    /**
     * Telegram Bot api url
     */
    private String telegramWebhookUrl = "https://api.telegram.org/bot%s/sendMessage";

    /**
     * Discord Notify url
     */
    private String discordWebhookUrl = "https://discord.com/api/v9/channels/%s/messages";

    /**
     * ServerChan Notify url
     */
    private String serverChanWebhookUrl = "https://sctapi.ftqq.com/%s.send";

    /**
     * ServerChan3 Notify url
     */
    private String serverChan3WebhookUrl = "https://%s.push.ft07.com/send/%s.send";

    /**
     * ServerChan Max Notify url
     */
    private String serverChanMaxWebhookUrl = "https://%s.max.ft07.com/%s.send";
    /**
     * Gotify Notify url
     */
    private String gotifyWebhookUrl = "https://push.example.de/message?token=%s";

    /**
     * Ntfy default server url
     */
    private String ntfyDefaultServerUrl = "https://ntfy.sh";

    /**
     * WPUSH Notify url
     */
    private String wpushWebhookUrl = "https://api.wpush.cn/api/v1/send";

    /**
     * PushPlus Notify url
     */
    private String pushPlusWebhookUrl = "https://www.pushplus.plus/send";

    /**
     * SSRF hardening allowlist: hosts that are explicitly allowed even when they
     * resolve to internal/private addresses (e.g. self-hosted notification
     * endpoints used under the trusted-user model). Supports exact host names
     * and {@code *.example.com} wildcard subdomains. Allowlisted hosts bypass
     * the internal-address check without DNS resolution.
     */
    private List<String> internalUrlAllowlist = new ArrayList<>();

    /**
     * Data entry configuration properties
     */
    private EntranceProperties entrance;

    /**
     * Inhibit configuration properties
     */
    private InhibitProperties inhibit;

    /**
     * Data entry configuration properties
     */
    @Getter
    @Setter
    public static class EntranceProperties {

        /**
         * kafka configuration information
         */
        private KafkaProperties kafka;

        /**
         * kafka configuration information
         */
        @Getter
        @Setter
        public static class KafkaProperties extends BaseKafkaProperties {

            /**
             * Whether the kafka data entry is started
             */
            private boolean enabled = true;
        }
    }

    /**
     * Inhibit configuration properties
     */
    @Getter
    @Setter
    public static class InhibitProperties {

        /**
         * inhibit rule cache ttl, default 4h
         */
        private long ttl = 4 * 60 * 60 * 1000L;
    }

}
