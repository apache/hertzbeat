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

package org.apache.hertzbeat.common.entity.alerter;

import static io.swagger.v3.oas.annotations.media.Schema.AccessMode.READ_ONLY;
import static io.swagger.v3.oas.annotations.media.Schema.AccessMode.READ_WRITE;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EntityListeners;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.springframework.data.annotation.CreatedBy;
import org.springframework.data.annotation.CreatedDate;
import org.springframework.data.annotation.LastModifiedBy;
import org.springframework.data.annotation.LastModifiedDate;
import org.springframework.data.jpa.domain.support.AuditingEntityListener;

/**
 * Message notification recipient entity
 */
@Entity
@Table(name = "hzb_notice_receiver")
@Data
@Builder(toBuilder = true)
@AllArgsConstructor
@NoArgsConstructor
@Schema(description = "Message notification recipient entity")
@EntityListeners(AuditingEntityListener.class)
public class NoticeReceiver {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Schema(title = "Recipient entity primary key index ID", description = "Recipient entity primary key index ID",
            example = "87584674384", accessMode = READ_ONLY)
    private Long id;

    @Schema(title = "Recipient name", description = "Recipient name",
            example = "tom", accessMode = READ_WRITE)
    @Size(max = 100)
    @NotBlank(message = "name can not null")
    private String name;

    @Schema(title = "Notification information method: 0-SMS 1-Email 2-webhook 3-WeChat Official Account 4-Enterprise WeChat Robot "
            + "5-DingTalk Robot 6-FeiShu Robot 7-Telegram Bot 8-SlackWebHook 9-Discord Bot 10-Enterprise WeChat app message "
            + "11-Huawei Cloud SMN 12-ServerChan 13-Gotify 14-FeiShu app message 15-Ntfy 16-WPUSH 17-Microsoft Teams 18-Bark",
            description = "Notification information method: "
                    + "0-SMS 1-Email 2-webhook 3-WeChat Official Account "
                    + "4-Enterprise WeChat Robot 5-DingTalk Robot 6-FeiShu Robot "
                    + "7-Telegram Bot 8-SlackWebHook 9-Discord Bot 10-Enterprise "
                    + "WeChat app message 11-Huawei Cloud SMN 12-ServerChan 13-Gotify 14-FeiShu app message "
                    + "15-Ntfy 16-WPUSH 17-Microsoft Teams 18-Bark",
            accessMode = READ_WRITE)
    @Min(0)
    @NotNull(message = "type can not null")
    private Byte type;

    @Schema(title = "Mobile number: Valid when the notification method is SMS",
            description = "Mobile number: Valid when the notification method is SMS",
            example = "18923435643", accessMode = READ_WRITE)
    @Size(max = 100)
    private String phone;

    @Schema(title = "Email account: Valid when the notification method is email",
            description = "Email account: Valid when the notification method is email",
            example = "tom@qq.com", accessMode = READ_WRITE)
    @Size(max = 100)
    private String email;

    @Schema(title = "URL address: The notification method is valid for webhook",
            description = "URL address: The notification method is valid for webhook",
            example = "https://www.tancloud.cn", accessMode = READ_WRITE)
    @Size(max = 1000)
    @Column(length = 1000)
    private String hookUrl;

    @Schema(title = "Auth Type: WebHook Authorization Type",
            description = "Auth Type: WebHook Authorization Type, one of the 'None', 'Basic' and 'Bearer'",
            example = "None", accessMode = READ_ONLY)
    @Size(max = 300)
    @Column(length = 300)
    private String hookAuthType;

    @Schema(title = "Auth Token: WebHook Authorization Token",
            description = "Auth Token: WebHook Authorization Token",
            example = "YWxpY2U6c3VwZXJtYW4", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String hookAuthToken;

    @Schema(title = "openId : The notification method is valid for WeChat official account, enterprise WeChat robot or FlyBook robot",
            description = "openId : The notification method is valid for WeChat official account, enterprise WeChat robot or FlyBook robot",
            example = "343432", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String wechatId;

    @Schema(title = "FeiShu app id : The notification method is valid for FeiShu app message",
            description = "FeiShu app id : The notification method is valid for FeiShu app message",
            example = "34823984635647", accessMode = READ_WRITE)
    @Size(max = 255)
    private String appId;

    @Schema(title = "Access token : The notification method is valid for DingTalk robot",
            description = "Access token : The notification method is valid for DingTalk robot",
            example = "34823984635647", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String accessToken;

    @Schema(title = "Telegram bot token : The notification method is valid for Telegram Bot",
            description = "Telegram bot token : The notification method is valid for Telegram Bot",
            example = "1499012345:AAEOB_wEYS-DZyPM3h5NzI8voJMXXXXXX", accessMode = READ_WRITE)
    private String tgBotToken;

    @Schema(title = "Telegram user id: The notification method is valid for Telegram Bot",
            description = "Telegram user id: The notification method is valid for Telegram Bot",
            example = "779294123", accessMode = READ_WRITE)
    private String tgUserId;

    @Schema(title = "Telegram message thread id: The notification method is valid for Telegram Bot",
            description = "TTelegram message thread id: The notification method is valid for Telegram Bot",
            example = "779294123", accessMode = READ_WRITE)
    private String tgMessageThreadId;

    @Schema(title = "FeiShu app message receiveType: 0-user 1-chat 2-party 3-all",
            description = "FeiShu app message receiveType: 0-user 1-chat 2-party 3-all",
            example = "1", accessMode = READ_WRITE)
    private Byte larkReceiveType;

    @Schema(title = "DingTalk,FeiShu,WeWork user id: The notification method is valid for DingTalk,FeiShu,WeWork Bot",
            description = "DingTalk,FeiShu,WeWork user id: The notification method is valid for DingTalk,FeiShu,WeWork Bot",
            example = "779294123", accessMode = READ_WRITE)
    private String userId;

    @Schema(title = "FeiShu app message chatId: The notification method is valid for FeiShu app message",
            description = "FeiShu app message chatId: The notification method is valid for FeiShu app message",
            example = "779294123", accessMode = READ_WRITE)
    private String chatId;

    @Schema(title = "URL address: The notification method is valid for Slack",
            description = "URL address: The notification method is valid for Slack",
            example = "https://hooks.slack.com/services/XXXX/XXXX/XXXX", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String slackWebHookUrl;

    @Schema(title = "Enterprise weChat message: The notification method is valid for Enterprise WeChat app message",
            description = "Enterprise weChat message: The notification method is valid for Enterprise WeChat app message",
            example = "ww1a603432123d0dc1", accessMode = READ_WRITE)
    private String corpId;

    @Schema(title = "Enterprise weChat appId: The notification method is valid for Enterprise WeChat app message",
            description = "Enterprise weChat appId: The notification method is valid for Enterprise WeChat app message",
            example = "1000001", accessMode = READ_WRITE)
    private Integer agentId;

    @Schema(title = "Enterprise weChat secret: The notification method is valid for Enterprise WeChat app message",
            description = "Enterprise weChat secret: The notification method is valid for Enterprise WeChat app message",
            example = "oUydwn92ey0lnuY02MixNa57eNK-20dJn5NEOG-u2uE", accessMode = READ_WRITE)
    private String appSecret;

    @Schema(title = "Enterprise weChat party id: The notification method is valid for Enterprise WeChat app message",
            description = "Enterprise weChat party id: The notification method is valid for Enterprise WeChat app message",
            example = "779294123", accessMode = READ_WRITE)
    private String partyId;

    @Schema(title = "Enterprise weChat tag id: The notification method is valid for Enterprise WeChat app message",
            description = "Enterprise weChat tag id: The notification method is valid for Enterprise WeChat app message",
            example = "779294123", accessMode = READ_WRITE)
    private String tagId;

    @Schema(title = "Discord channel id: The notification method is valid for Discord",
            description = "Discord channel id: The notification method is valid for Discord",
            example = "1065303416030642266", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String discordChannelId;

    @Schema(title = "Discord bot token: The notification method is valid for Discord",
            description = "Discord bot token: The notification method is valid for Discord",
            example = "MTA2NTMwMzU0ODY4Mzg4MjUzNw.xxxxx.xxxxxxx", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String discordBotToken;

    @Schema(title = "huawei cloud SMN ak: If the notification method is valid for huawei cloud SMN",
            description = "huawei cloud SMN ak: If the notification method is valid for huawei cloud SMN",
            example = "NCVBODJOEYHSW3VNXXXX", accessMode = READ_WRITE)
    @Size(max = 22)
    @Column(length = 22)
    private String smnAk;

    @Schema(title = "huawei cloud SMN sk: If the notification method is valid for huawei cloud SMN",
            description = "huawei cloud SMN sk: If the notification method is valid for huawei cloud SMN",
            example = "nmSNhUJN9MlpPl8lfCsgdA0KvHCL9JXXXX", accessMode = READ_WRITE)
    @Size(max = 42)
    @Column(length = 42)
    private String smnSk;

    @Schema(title = "huawei cloud SMN projectId: If the notification method is valid for huawei cloud SMN",
            description = "huawei cloud SMN projectId: If the notification method is valid for huawei cloud SMN",
            example = "320c2fb11edb47a481c299c1XXXXXX", accessMode = READ_WRITE)
    @Size(max = 32)
    @Column(length = 32)
    private String smnProjectId;

    @Schema(title = "huawei cloud SMN region: If the notification method is valid for huawei cloud SMN",
            description = "huawei cloud SMN region: If the notification method is valid for huawei cloud SMN",
            example = "cn-east-3", accessMode = READ_WRITE)
    @Size(max = 32)
    @Column(length = 32)
    private String smnRegion;

    @Schema(title = "huawei cloud SMN TopicUrn: If the notification method is valid for huawei cloud SMN",
            description = "huawei cloud SMN TopicUrn: If the notification method is valid for huawei cloud SMN",
            example = "urn:smn:cn-east-3:xxx:hertzbeat_test", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String smnTopicUrn;

    @Schema(title = "serverChanToken : The notification method is valid for ServerChan",
            description = "serverChanToken : The notification method is valid for ServerChan",
            example = "SCT193569TSNm6xIabdjqeZPtOGOWcvU1e", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String serverChanToken;

    @Schema(title = "Gotify token : The notification method is valid for Gotify",
            description = "Gotify token : The notification method is valid for Gotify",
            example = "A845h__ZMqDxZlO", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String gotifyToken;

    @Schema(title = "Ntfy server URL : The notification method is valid for Ntfy",
            description = "Ntfy server URL : The notification method is valid for Ntfy, default is https://ntfy.sh",
            example = "https://ntfy.sh", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String ntfyServerUrl;

    @Schema(title = "Ntfy topic : The notification method is valid for Ntfy",
            description = "Ntfy topic : The notification method is valid for Ntfy",
            example = "hertzbeat-alerts", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String ntfyTopic;

    @Schema(title = "Ntfy access token : Bearer token for self-hosted ntfy servers with authentication",
            description = "Ntfy access token : Bearer token for self-hosted ntfy servers with authentication",
            example = "tk_AgQdq7mVBoFD37zQVN29RhuMzNIz2", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String ntfyToken;

    @Schema(title = "WPUSH API key (apikey) : The notification method is valid for WPUSH",
            description = "WPUSH API key (apikey) : The notification method is valid for WPUSH",
            example = "wpush-xxxxxxxxxxxxxxxx", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String wpushToken;

    @Schema(title = "WPUSH channel : Optional channel, default wechat",
            description = "WPUSH channel : Optional channel such as wechat, default wechat",
            example = "wechat", accessMode = READ_WRITE)
    @Size(max = 64)
    @Column(length = 64)
    private String wpushChannel;

    @Schema(title = "WPUSH topic_code : Optional topic code for channel subscription",
            description = "WPUSH topic_code : Optional topic code for channel subscription",
            example = "topic_demo", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String wpushTopicCode;

    @Schema(title = "Microsoft Teams Workflows webhook URL",
            description = "HTTPS webhook URL created by a Teams Workflows (Power Automate) flow",
            example = "https://prod-00.westus.logic.azure.com/workflows/xxx/triggers/manual/paths/invoke?sig=abc",
            accessMode = READ_WRITE)
    @Size(max = 1000)
    @Column(length = 1000)
    private String teamsWebHookUrl;

    @Schema(title = "Bark server URL : The notification method is valid for Bark",
            description = "Bark server URL : The notification method is valid for Bark, default is https://api.day.app",
            example = "https://api.day.app", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String barkServerUrl;

    @Schema(title = "Bark device key : The notification method is valid for Bark",
            description = "Bark device key : The key the Bark app shows for the device that receives the push",
            example = "pBNbGYVqcDFCLQmDSTEPdG", accessMode = READ_WRITE)
    @Size(max = 300)
    @Column(length = 300)
    private String barkDeviceKey;

    @Schema(title = "The creator of this record", example = "tom",
            accessMode = READ_ONLY)
    @CreatedBy
    private String creator;

    @Schema(title = "This record was last modified by", example = "tom", accessMode = READ_ONLY)
    @LastModifiedBy
    private String modifier;

    @Schema(title = "Record creation time (millisecond timestamp)",
            example = "1612198922000", accessMode = READ_ONLY)
    @CreatedDate
    private LocalDateTime gmtCreate;

    @Schema(title = "Record the latest modification time (timestamp in milliseconds)",
            example = "1612198444000", accessMode = READ_ONLY)
    @LastModifiedDate
    private LocalDateTime gmtUpdate;

}
