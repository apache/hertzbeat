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

package org.apache.hertzbeat.manager.inspection;

import jakarta.mail.Session;
import jakarta.mail.Transport;
import jakarta.mail.internet.InternetAddress;
import java.nio.file.Path;
import java.util.Properties;
import java.util.function.BooleanSupplier;
import org.apache.hertzbeat.alert.service.NoticeConfigService;
import org.apache.hertzbeat.base.dao.GeneralConfigDao;
import org.apache.hertzbeat.common.entity.dto.MailServerConfig;
import org.apache.hertzbeat.common.util.JsonUtil;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mail.javamail.JavaMailSenderImpl;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.stereotype.Service;

/** Reuses HertzBeat receiver IDs and email server settings; never retries an uncertain SMTP handoff. */
@Service
public class InspectionMailDelivery {
    private final NoticeConfigService receivers;
    private final GeneralConfigDao configurations;
    private final ObjectProvider<JavaMailSender> defaults;
    private final boolean enabled;
    private final int testPort;

    public InspectionMailDelivery(NoticeConfigService receivers, GeneralConfigDao configurations,
            ObjectProvider<JavaMailSender> defaults,
            @Value("${hertzbeat.inspection.mail.enabled:false}") boolean enabled,
            @Value("${hertzbeat.inspection.mail.test-port:0}") int testPort) {
        this.receivers = receivers;
        this.configurations = configurations;
        this.defaults = defaults;
        this.enabled = enabled;
        this.testPort = testPort;
    }

    public Delivery deliver(boolean test, long receiverId, String identity, Path artifact, BooleanSupplier cancelled) throws Exception {
        if (test ? testPort < 1 || testPort > 65535 : !enabled) throw new IllegalArgumentException("REAL_MAIL_DELIVERY_NOT_ENABLED");
        String recipient = "inspection-test@localhost.invalid";
        if (receiverId > 0) {
            var receiver = receivers.getReceiverById(receiverId);
            if (receiver == null || receiver.getType() == null || receiver.getType() != 1) throw new IllegalArgumentException("MAIL_RECEIVER_UNAVAILABLE");
            recipient = receiver.getEmail();
        } else if (!test) throw new IllegalArgumentException("MAIL_RECEIVER_REQUIRED");
        var address = new InternetAddress(recipient, true);
        address.validate();
        if (test && !address.getAddress().endsWith("@localhost.invalid")) throw new IllegalArgumentException("TEST_RECEIVER_REQUIRED");
        JavaMailSenderImpl sender = sender(test);
        var message = sender.createMimeMessage();
        var helper = new MimeMessageHelper(message, true, "UTF-8");
        helper.setFrom(test ? "inspection-test@localhost.invalid" : sender.getUsername());
        helper.setTo(address);
        helper.setSubject("HertzBeat inspection report");
        helper.setText("Inspection execution: " + identity, false);
        helper.addAttachment(artifact.getFileName().toString(), artifact.toFile());
        message.saveChanges();
        message.setHeader("Message-ID", "<" + identity + "@inspection.hertzbeat>");
        Transport transport = Session.getInstance(sender.getJavaMailProperties()).getTransport("smtp");
        boolean sending = false;
        try {
            if (cancelled.getAsBoolean()) throw new IllegalArgumentException("CANCELLED");
            transport.connect(sender.getHost(), sender.getPort(), sender.getUsername(), sender.getPassword());
            if (cancelled.getAsBoolean()) throw new IllegalArgumentException("CANCELLED");
            sending = true;
            transport.sendMessage(message, message.getAllRecipients());
            return new Delivery("ACCEPTED", null, test ? "LOCAL_SMTP" : "NOTICE_RECEIVER");
        } catch (jakarta.mail.MessagingException failed) {
            return new Delivery(sending ? "UNKNOWN" : "FAILED", sending ? "MAIL_OUTCOME_UNKNOWN" : "MAIL_CONNECTION_FAILED",
                    test ? "LOCAL_SMTP" : "NOTICE_RECEIVER");
        } finally {
            // Failure of QUIT cannot erase a received final DATA acknowledgement.
            try { transport.close(); } catch (jakarta.mail.MessagingException ignored) { /* Already accounted for above. */ }
        }
    }

    private JavaMailSenderImpl sender(boolean test) {
        var sender = new JavaMailSenderImpl();
        Properties properties = new Properties();
        if (test) {
            sender.setHost("127.0.0.1");
            sender.setPort(testPort);
        } else {
            var value = configurations.findByType("email");
            MailServerConfig config = value == null ? null : JsonUtil.fromJson(value.getContent(), MailServerConfig.class);
            if (config != null && config.isEnable()) {
                sender.setHost(config.getEmailHost());
                sender.setPort(config.getEmailPort());
                sender.setUsername(config.getEmailUsername());
                sender.setPassword(config.getEmailPassword());
                properties.setProperty("mail.smtp.ssl.enable", Boolean.toString(config.isEmailSsl()));
                properties.setProperty("mail.smtp.starttls.enable", Boolean.toString(config.isEmailStarttls()));
            } else if (defaults.getIfAvailable() instanceof JavaMailSenderImpl configured) {
                sender.setHost(configured.getHost());
                sender.setPort(configured.getPort());
                sender.setUsername(configured.getUsername());
                sender.setPassword(configured.getPassword());
                properties.putAll(configured.getJavaMailProperties());
            } else throw new IllegalArgumentException("MAIL_SERVER_UNAVAILABLE");
            properties.setProperty("mail.smtp.auth", Boolean.toString(sender.getUsername() != null));
            properties.remove("mail.smtp.ssl.trust");
            properties.setProperty("mail.smtp.ssl.checkserveridentity", "true");
        }
        properties.setProperty("mail.smtp.connectiontimeout", "2000");
        properties.setProperty("mail.smtp.timeout", "2000");
        properties.setProperty("mail.smtp.writetimeout", "2000");
        properties.setProperty("mail.smtp.quitwait", "false");
        sender.setJavaMailProperties(properties);
        return sender;
    }

    /** ACCEPTED means SMTP acknowledged DATA, not inbox delivery. */
    public record Delivery(String state, String errorCode, String transport) { }
}
