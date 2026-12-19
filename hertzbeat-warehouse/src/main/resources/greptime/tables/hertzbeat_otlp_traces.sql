-- Licensed to the Apache Software Foundation (ASF) under one or more
-- contributor license agreements.  See the NOTICE file distributed with
-- this work for additional information regarding copyright ownership.
-- The ASF licenses this file to You under the Apache License, Version 2.0
-- (the "License"); you may not use this file except in compliance with
-- the License.  You may obtain a copy of the License at
--
--     http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.

CREATE TABLE IF NOT EXISTS hertzbeat_otlp_traces (
  "timestamp" TIMESTAMP(9) NOT NULL,
  "timestamp_end" TIMESTAMP(9) NULL,
  "duration_nano" BIGINT NULL,
  "parent_span_id" STRING NULL SKIPPING INDEX WITH(false_positive_rate = '0.01', granularity = '10240', type = 'BLOOM'),
  "trace_id" STRING NULL SKIPPING INDEX WITH(false_positive_rate = '0.01', granularity = '10240', type = 'BLOOM'),
  "span_id" STRING NULL,
  "span_kind" STRING NULL,
  "span_name" STRING NULL,
  "span_status_code" STRING NULL,
  "span_status_message" STRING NULL,
  "trace_state" STRING NULL,
  "scope_name" STRING NULL,
  "scope_version" STRING NULL,
  "service_name" STRING NULL SKIPPING INDEX WITH(false_positive_rate = '0.01', granularity = '10240', type = 'BLOOM'),
  "span_attributes" JSON2(
    max_auto_expanded_paths = 100
  ) NULL,
  "scope_attributes" JSON2(
    max_auto_expanded_paths = 100
  ) NULL,
  "resource_attributes" JSON2(
    max_auto_expanded_paths = 100
  ) NULL,
  "span_events" JSON NULL,
  "span_links" JSON NULL,
  TIME INDEX ("timestamp"),
  PRIMARY KEY ("service_name")
)
PARTITION ON COLUMNS ("trace_id") (
  trace_id < '1',
  trace_id >= '1' AND trace_id < '2',
  trace_id >= '2' AND trace_id < '3',
  trace_id >= '3' AND trace_id < '4',
  trace_id >= '4' AND trace_id < '5',
  trace_id >= '5' AND trace_id < '6',
  trace_id >= '6' AND trace_id < '7',
  trace_id >= '7' AND trace_id < '8',
  trace_id >= '8' AND trace_id < '9',
  trace_id >= '9' AND trace_id < 'a',
  trace_id >= 'a' AND trace_id < 'b',
  trace_id >= 'b' AND trace_id < 'c',
  trace_id >= 'c' AND trace_id < 'd',
  trace_id >= 'd' AND trace_id < 'e',
  trace_id >= 'e' AND trace_id < 'f',
  trace_id >= 'f'
)
ENGINE=mito
WITH(
  append_mode = 'true',
  'greptime.semantic.entity.service.id' = 'service_name',
  'greptime.semantic.pipeline' = 'greptime_trace_v2',
  'greptime.semantic.signal_type' = 'trace',
  'greptime.semantic.source' = 'opentelemetry',
  'greptime.semantic.trace.conventions' = 'unknown',
  table_data_model = 'greptime_trace_v2'
)
