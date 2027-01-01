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

package org.apache.hertzbeat.collector.collect.ntp;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.net.InetAddress;
import java.util.List;
import org.apache.commons.net.ntp.NTPUDPClient;
import org.apache.commons.net.ntp.NtpV3Impl;
import org.apache.commons.net.ntp.NtpV3Packet;
import org.apache.commons.net.ntp.TimeInfo;
import org.apache.commons.net.ntp.TimeStamp;
import org.apache.hertzbeat.common.constants.CommonConstants;
import org.apache.hertzbeat.common.entity.job.Metrics;
import org.apache.hertzbeat.common.entity.job.protocol.NtpProtocol;
import org.apache.hertzbeat.common.entity.message.CollectRep;
import org.junit.jupiter.api.Test;
import org.mockito.MockedConstruction;
import org.mockito.Mockito;

class NtpCollectImplNullDetailsTest {

    @Test
    void reportsNullDetailsWithoutFailingCollection() {
        NtpCollectImpl ntpCollect = new NtpCollectImpl();
        NtpProtocol protocol = NtpProtocol.builder()
                .host("127.0.0.1")
                .port("123")
                .timeout("10")
                .build();
        NtpV3Packet packet = new NtpV3Impl();
        packet.setVersion(4);
        packet.setTransmitTime(new TimeStamp(1000L));
        packet.setReceiveTimeStamp(new TimeStamp(1000L));
        TimeInfo timeInfo = new TimeInfo(packet, 1000L, false);

        try (MockedConstruction<NTPUDPClient> mocked = Mockito.mockConstruction(NTPUDPClient.class,
                (client, context) -> {
                    Mockito.doNothing().when(client).open();
                    Mockito.when(client.getTime(InetAddress.getByName(protocol.getHost()))).thenReturn(timeInfo);
                })) {
            CollectRep.MetricsData.Builder builder = CollectRep.MetricsData.newBuilder();
            Metrics metrics = new Metrics();
            metrics.setNtp(protocol);
            metrics.setAliasFields(List.of("delay", "version"));
            ntpCollect.preCheck(metrics);
            ntpCollect.collect(builder, metrics);

            assertEquals(1, builder.getValuesCount());
            assertEquals(CommonConstants.NULL_VALUE, builder.getValues(0).getColumns(0));
            assertEquals("4", builder.getValues(0).getColumns(1));
        }
    }
}
