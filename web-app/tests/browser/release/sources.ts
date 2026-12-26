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
export const sourceTitles = {
  quick_start: 'Quick start (demo data)',
  java: 'Java',
  dotnet: '.NET',
  nodejs: 'Node.js',
  python: 'Python',
  php: 'PHP',
  go: 'Go',
  other_languages: 'Generic OTLP (instrumented applications)',
  ruby: 'Ruby',
  rust: 'Rust',
  elixir: 'Elixir',
  swift: 'Swift',
  cpp: 'C++',
  hertzbeat_hybrid_collector: 'OTLP relay',
  opentelemetry_collector: 'OpenTelemetry Collector',
  logstash: 'Logstash',
  vector: 'Vector',
  hertzbeat_host_metrics: 'Host metrics',
  hertzbeat_prometheus: 'Prometheus scrape',
  hertzbeat_file_logs: 'File logs',
  fluent_bit: 'Fluent Bit',
  fluentd: 'Fluentd',
  syslog: 'Syslog',
  nginx: 'NGINX access logs'
};

export const apps = [
  ['java', 'java', 'Java JAR', 'java_java_jar_zero_code'],
  ['spring', 'java', 'Spring Boot', 'java_spring_boot_zero_code'],
  ['node', 'nodejs', 'Node.js', 'nodejs_nodejs_zero_code'],
  ['express', 'nodejs', 'Express', 'nodejs_express_zero_code'],
  ['dotnet', 'dotnet', 'ASP.NET Core', 'dotnet_aspnet_core_zero_code'],
  ['go', 'go', 'Official SDK', 'go_go_generic_sdk'],
  ['php', 'php', 'PHP', 'php_php_generic_zero_code'],
  ['laravel', 'php', 'Laravel', 'php_laravel_zero_code'],
  ['flask', 'python', 'Flask', 'python_flask_zero_code'],
  ['django', 'python', 'Django', 'python_django_zero_code']
] as const;
