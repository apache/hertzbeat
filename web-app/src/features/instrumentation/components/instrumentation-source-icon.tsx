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

import {
  ApiOutlined,
  CodeOutlined,
  DesktopOutlined,
  FileSearchOutlined,
  ThunderboltOutlined,
  AuditOutlined,
  SendOutlined,
  CodeSandboxOutlined
} from '@ant-design/icons';
import cppIcon from 'devicon/icons/cplusplus/cplusplus-original.svg';
import dockerIcon from 'devicon/icons/docker/docker-original.svg';
import dotnetIcon from 'devicon/icons/dotnetcore/dotnetcore-original.svg';
import elixirIcon from 'devicon/icons/elixir/elixir-original.svg';
import expressIcon from 'devicon/icons/express/express-original.svg';
import flaskIcon from 'devicon/icons/flask/flask-original.svg';
import djangoIcon from 'devicon/icons/django/django-plain.svg';
import laravelIcon from 'devicon/icons/laravel/laravel-original.svg';
import logstashIcon from 'devicon/icons/logstash/logstash-original.svg';
import otelIcon from 'devicon/icons/opentelemetry/opentelemetry-original.svg';
import prometheusIcon from 'devicon/icons/prometheus/prometheus-original.svg';
import goIcon from 'devicon/icons/go/go-original.svg';
import javaSvg from 'devicon/icons/java/java-original.svg?raw';
import kubernetesIcon from 'devicon/icons/kubernetes/kubernetes-original.svg';
import linuxIcon from 'devicon/icons/linux/linux-original.svg';
import nginxIcon from 'devicon/icons/nginx/nginx-original.svg';
import nodeSvg from 'devicon/icons/nodejs/nodejs-original.svg?raw';
import phpIcon from 'devicon/icons/php/php-original.svg';
import pythonSvg from 'devicon/icons/python/python-original.svg?raw';
import rubyIcon from 'devicon/icons/ruby/ruby-original.svg';
import rustIcon from 'devicon/icons/rust/rust-original.svg';
import springSvg from 'devicon/icons/spring/spring-original.svg?raw';
import swiftIcon from 'devicon/icons/swift/swift-original.svg';

import type { SourceEntry } from '../model/instrumentation-v2-contract';
import styles from './instrumentation-shell.module.css';

// These inlined brands share their raw Devicon assets with the topology canvas.
function svgImageUrl(svg: string) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const javaIcon = svgImageUrl(javaSvg);

const branded: Record<string, string> = {
  java: javaIcon,
  dotnet: dotnetIcon,
  nodejs: svgImageUrl(nodeSvg),
  python: svgImageUrl(pythonSvg),
  php: phpIcon,
  go: goIcon,
  ruby: rubyIcon,
  rust: rustIcon,
  swift: swiftIcon,
  cpp: cppIcon,
  nginx: nginxIcon,
  elixir: elixirIcon,
  logstash: logstashIcon,
  'other-languages': otelIcon,
  'opentelemetry-collector': otelIcon,
  'hertzbeat-prometheus': prometheusIcon,
  'hertzbeat-hybrid-collector': '/assets/logo.svg',
  'fluent-bit': '/assets/telemetry/fluent-bit.svg',
  fluentd: '/assets/telemetry/fluentd.svg',
  vector: '/assets/telemetry/vector.svg'
};

export function InstrumentationSourceIcon({ source }: { source: SourceEntry }) {
  const image = branded[source.iconKey];
  if (image)
    return <img className={styles.sourceIcon} data-brand={source.iconKey} src={image} alt="" aria-hidden="true" />;
  const Icon = sourceSymbols[source.iconKey] ?? ApiOutlined;
  return <Icon className={styles.sourceIcon} aria-hidden="true" />;
}

const sourceSymbols: Record<string, typeof DesktopOutlined> = {
  'hertzbeat-host-metrics': DesktopOutlined,
  'hertzbeat-file-logs': FileSearchOutlined,
  syslog: AuditOutlined,
  'quick-start': ThunderboltOutlined
};

export function InstrumentationChoiceIcon({ value }: { value: string }) {
  const image = choiceIcons[value];
  if (image) return <img className={styles.choiceIcon} data-brand={value} src={image} alt="" aria-hidden="true" />;
  const Icon = choiceSymbols[value] ?? CodeOutlined;
  return <Icon className={styles.choiceIcon} aria-hidden="true" />;
}

const choiceSymbols: Record<string, typeof DesktopOutlined> = {
  vm: DesktopOutlined,
  sdk: CodeSandboxOutlined,
  ebpf: SendOutlined
};

const choiceIcons: Record<string, string> = {
  spring_boot: svgImageUrl(springSvg),
  java_jar: javaIcon,
  nodejs: branded.nodejs!,
  express: expressIcon,
  django: djangoIcon,
  flask: flaskIcon,
  laravel: laravelIcon,
  php_generic: phpIcon,
  aspnet_core: dotnetIcon,
  docker: dockerIcon,
  kubernetes: kubernetesIcon,
  linux_amd64: linuxIcon,
  linux_arm64: linuxIcon
};
