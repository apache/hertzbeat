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

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.PrintWriter;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.apache.hertzbeat.alert.service.NoticeConfigService;
import org.apache.hertzbeat.base.dao.GeneralConfigDao;
import org.apache.hertzbeat.common.entity.alerter.NoticeReceiver;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.mail.javamail.JavaMailSender;

class InspectionMailDeliveryTest {
    @TempDir Path directory;

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void actualLocalSmtpUsesExistingReceiverAndClassifiesLostAcknowledgement(boolean acknowledge) throws Exception {
        try (var server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            server.setSoTimeout(5000);
            var captured = CompletableFuture.supplyAsync(() -> receive(server, acknowledge));
            var receivers = mock(NoticeConfigService.class);
            when(receivers.getReceiverById(55L)).thenReturn(NoticeReceiver.builder().id(55L).type((byte) 1)
                    .email("synthetic@localhost.invalid").build());
            var service = new InspectionMailDelivery(receivers, mock(GeneralConfigDao.class),
                    new StaticListableBeanFactory().getBeanProvider(JavaMailSender.class), false, server.getLocalPort());
            Path file = directory.resolve("synthetic.html");
            Files.writeString(file, "<h1>Synthetic evidence</h1>");
            var result = service.deliver(true, 55L, "synthetic-run.synthetic-node", file, () -> false);
            assertEquals(acknowledge ? "ACCEPTED" : "UNKNOWN", result.state());
            assertEquals(acknowledge ? null : "MAIL_OUTCOME_UNKNOWN", result.errorCode());
            String message = captured.get(5, TimeUnit.SECONDS);
            assertTrue(message.contains("To: synthetic@localhost.invalid"));
            assertTrue(message.contains("synthetic.html"));
            assertTrue(message.contains("Message-ID: <synthetic-run.synthetic-node@inspection.hertzbeat>"));
        }
    }

    private static String receive(ServerSocket server, boolean acknowledge) {
        try (var socket = server.accept();
                var input = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
                var output = new PrintWriter(socket.getOutputStream(), true, StandardCharsets.UTF_8)) {
            socket.setSoTimeout(5000);
            output.print("220 localhost test receiver\r\n");
            output.flush();
            StringBuilder message = new StringBuilder();
            String line;
            while ((line = input.readLine()) != null) {
                if (line.equals("DATA")) {
                    output.print("354 End with dot\r\n");
                    output.flush();
                    while ((line = input.readLine()) != null && !line.equals(".")) message.append(line).append('\n');
                    if (!acknowledge) return message.toString();
                    output.print("250 accepted\r\n");
                    output.flush();
                } else if (line.equals("QUIT")) {
                    output.print("221 bye\r\n");
                    output.flush();
                    return message.toString();
                } else {
                    output.print("250 localhost\r\n");
                    output.flush();
                }
            }
            return message.toString();
        } catch (Exception failure) {
            throw new IllegalStateException("LOCAL_SMTP_FIXTURE_FAILED", failure);
        }
    }
}
