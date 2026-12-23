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

package org.apache.hertzbeat.manager.scheduler;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertTrue;
import java.util.HashMap;
import java.util.Map;
import org.apache.hertzbeat.common.util.SnowFlakeIdGenerator;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * Test case for {@link ConsistentHash}
 */
public class ConsistentHashTest {

    private ConsistentHash consistentHash;

    @BeforeEach
    void setUp() {
        consistentHash = new ConsistentHash();
    }

    @Test
    void testAddNode() {
        String job1 = "job1";
        long jobId1 = SnowFlakeIdGenerator.generateId();
        String job2 = "job2";
        long jobId2 = SnowFlakeIdGenerator.generateId();
        String job3 = "job3";
        long jobId3 = SnowFlakeIdGenerator.generateId();
        ConsistentHash.Node node1 = new ConsistentHash.Node("node1", "public", "192.168.0.1", System.currentTimeMillis(), (byte) 10);
        ConsistentHash.Node node2 = new ConsistentHash.Node("node2", "public", "192.168.0.2", System.currentTimeMillis(), (byte) 10);
        consistentHash.addNode(node1);
        consistentHash.dispatchJob(job1, jobId1);
        consistentHash.dispatchJob(job2, jobId2);
        consistentHash.dispatchJob(job3, jobId3);
        consistentHash.addNode(node2);
        assertTrue(node2.getAssignJobs().getAddingJobs().containsAll(node1.getAssignJobs().getRemovingJobs()));
        assertTrue(node2.getAssignJobs().getAddingJobs().containsAll(node2.getAssignJobs().getRemovingJobs()));
        assertSame(consistentHash.getNode("node1"), node1);
        assertSame(consistentHash.getNode("node2"), node2);
    }

    @Test
    void testDispatchJob() {
        String job1 = "job1";
        long jobId1 = SnowFlakeIdGenerator.generateId();
        ConsistentHash.Node res1 = consistentHash.dispatchJob(job1, jobId1);
        assertNull(res1);
        ConsistentHash.Node node1 = new ConsistentHash.Node("node1", "public", "192.168.0.1", System.currentTimeMillis(), (byte) 10);
        consistentHash.addNode(node1);
        String job2 = "job2";
        long jobId2 = SnowFlakeIdGenerator.generateId();
        ConsistentHash.Node res2 = consistentHash.dispatchJob(job2, jobId2);
        assertSame(res2, node1);
        assertTrue(consistentHash.getDispatchJobCache().isEmpty());
    }

    @Test
    void testRemoveNode() {
        String job1 = "job1";
        long jobId1 = SnowFlakeIdGenerator.generateId();
        String job2 = "job2";
        long jobId2 = SnowFlakeIdGenerator.generateId();
        String job3 = "job3";
        long jobId3 = SnowFlakeIdGenerator.generateId();
        ConsistentHash.Node node1 = new ConsistentHash.Node("node1", "public", "192.168.0.1", System.currentTimeMillis(), (byte) 10);
        ConsistentHash.Node node2 = new ConsistentHash.Node("node2", "public", "192.168.0.2", System.currentTimeMillis(), (byte) 10);
        consistentHash.addNode(node1);
        consistentHash.addNode(node2);
        consistentHash.dispatchJob(job1, jobId1);
        consistentHash.dispatchJob(job2, jobId2);
        consistentHash.dispatchJob(job3, jobId3);
        consistentHash.removeNode(node2.getIdentity());
        assertTrue(node1.getAssignJobs().getAddingJobs().containsAll(node2.getAssignJobs().getRemovingJobs()));
        assertSame(consistentHash.getNode("node1"), node1);
        assertNull(consistentHash.getNode("node2"));
        consistentHash.removeNode(node1.getIdentity());
        assertEquals(3, consistentHash.getDispatchJobCache().size());
    }

    @Test
    void testAddNodeAtRingMaxSplitsWrappedArcCorrectly() {
        // With quality=1, addNode hashes identity + "0":
        // hash("nodeB0") = 104_232_753, hash("nodeA0") = 1_347_324_248
        ConsistentHash.Node nodeB = new ConsistentHash.Node("nodeB", "public", "127.0.0.1", 0L, (byte) 1);
        ConsistentHash.Node nodeA = new ConsistentHash.Node("nodeA", "public", "127.0.0.2", 0L, (byte) 1);
        consistentHash.addNode(nodeB);
        consistentHash.dispatchJob(50_000_000, 1L, true);      // <= nodeB0: must stay on nodeB
        consistentHash.dispatchJob(500_000_000, 2L, true);     // (nodeB0, nodeA0]: must migrate to nodeA
        consistentHash.dispatchJob(2_000_000_000, 3L, true);   // > nodeA0: still wraps to nodeB

        consistentHash.addNode(nodeA);

        assertSame(nodeB, consistentHash.preDispatchJob(50_000_000));
        assertSame(nodeA, consistentHash.preDispatchJob(500_000_000));
        assertSame(nodeB, consistentHash.preDispatchJob(2_000_000_000));

        assertTrue(nodeB.getAssignJobs().getJobs().contains(1L));
        assertFalse(nodeB.getAssignJobs().getRemovingJobs().contains(1L));
        assertFalse(nodeA.getAssignJobs().getAddingJobs().contains(1L));

        assertFalse(nodeB.getAssignJobs().getJobs().contains(2L));
        assertTrue(nodeB.getAssignJobs().getRemovingJobs().contains(2L));
        assertTrue(nodeA.getAssignJobs().getAddingJobs().contains(2L));

        assertTrue(nodeB.getAssignJobs().getJobs().contains(3L));
        assertFalse(nodeB.getAssignJobs().getRemovingJobs().contains(3L));
        assertFalse(nodeA.getAssignJobs().getAddingJobs().contains(3L));
    }

    @Test
    void testAddNodeAtRingMinMigratesWrappedAndLowerJobs() {
        // With quality=1: hash("nodeC0") = 12_507_817 < hash("nodeB0") = 104_232_753 < hash("nodeA0") = 1_347_324_248
        ConsistentHash.Node nodeB = new ConsistentHash.Node("nodeB", "public", "127.0.0.1", 0L, (byte) 1);
        ConsistentHash.Node nodeA = new ConsistentHash.Node("nodeA", "public", "127.0.0.2", 0L, (byte) 1);
        ConsistentHash.Node nodeC = new ConsistentHash.Node("nodeC", "public", "127.0.0.3", 0L, (byte) 1);
        consistentHash.addNode(nodeB);
        consistentHash.addNode(nodeA);
        consistentHash.dispatchJob(5_000_000, 1L, true);       // <= nodeC0: must migrate to nodeC
        consistentHash.dispatchJob(50_000_000, 2L, true);      // (nodeC0, nodeB0]: must stay on nodeB
        assertSame(nodeB, consistentHash.dispatchJob(2_000_000_000, 3L, true)); // > nodeA0: wraps to nodeC

        consistentHash.addNode(nodeC);

        assertSame(nodeC, consistentHash.preDispatchJob(5_000_000));
        assertSame(nodeB, consistentHash.preDispatchJob(50_000_000));
        assertSame(nodeC, consistentHash.preDispatchJob(2_000_000_000));

        assertTrue(nodeB.getAssignJobs().getRemovingJobs().contains(1L));
        assertTrue(nodeC.getAssignJobs().getAddingJobs().contains(1L));
        assertFalse(nodeB.getAssignJobs().getJobs().contains(1L));

        assertTrue(nodeB.getAssignJobs().getJobs().contains(2L));
        assertFalse(nodeB.getAssignJobs().getRemovingJobs().contains(2L));
        assertFalse(nodeC.getAssignJobs().getAddingJobs().contains(2L));

        assertTrue(nodeB.getAssignJobs().getRemovingJobs().contains(3L));
        assertTrue(nodeC.getAssignJobs().getAddingJobs().contains(3L));
        assertFalse(nodeB.getAssignJobs().getJobs().contains(3L));
    }

    @Test
    void testAddNodesPreservesConsistentRoutingForAllJobs() {
        ConsistentHash.Node node1 = new ConsistentHash.Node("collector-1", "public", "192.168.0.1", 0L, (byte) 10);
        ConsistentHash.Node node2 = new ConsistentHash.Node("collector-2", "public", "192.168.0.2", 0L, (byte) 10);
        ConsistentHash.Node node3 = new ConsistentHash.Node("collector-3", "public", "192.168.0.3", 0L, (byte) 10);
        consistentHash.addNode(node1);

        Map<Long, String> jobKeys = new HashMap<>();
        for (long i = 1; i <= 100; i++) {
            String key = "10.0.0." + i + ":app-" + (i % 7);
            jobKeys.put(i, key);
            consistentHash.dispatchJob(key, i);
        }

        consistentHash.addNode(node2);
        flushRebalancedJobs(node1, node2);
        consistentHash.addNode(node3);
        flushRebalancedJobs(node1, node2, node3);

        for (Map.Entry<Long, String> entry : jobKeys.entrySet()) {
            long jobId = entry.getKey();
            ConsistentHash.Node expectedNode = consistentHash.preDispatchJob(entry.getValue());
            for (ConsistentHash.Node node : new ConsistentHash.Node[]{node1, node2, node3}) {
                assertEquals(node == expectedNode, node.getAssignJobs().getJobs().contains(jobId),
                        "Job " + jobId + " assignment mismatch on " + node.getIdentity());
            }
        }
    }

    private static void flushRebalancedJobs(ConsistentHash.Node... nodes) {
        for (ConsistentHash.Node node : nodes) {
            AssignJobs assignJobs = node.getAssignJobs();
            assignJobs.addAssignJobs(assignJobs.getAddingJobs());
            assignJobs.getAddingJobs().clear();
            assignJobs.clearRemovingJobs();
        }
    }

}
 
