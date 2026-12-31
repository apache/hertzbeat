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

import { describe, expect, it } from 'vitest';

import en from '@/assets/i18n/en-us.json';
import ja from '@/assets/i18n/ja-jp.json';
import pt from '@/assets/i18n/pt-br.json';
import zhCn from '@/assets/i18n/zh-cn.json';
import zhTw from '@/assets/i18n/zh-tw.json';

const locales = { 'en-US': en, 'zh-CN': zhCn, 'zh-TW': zhTw, 'ja-JP': ja, 'pt-BR': pt };
const directoryGroups = ['quick_start', 'applications', 'collectors', 'logs', 'infrastructure'] as const;
const directorySources = [
  'quick_start',
  'java',
  'dotnet',
  'nodejs',
  'python',
  'php',
  'go',
  'other_languages',
  'ruby',
  'rust',
  'elixir',
  'swift',
  'cpp',
  'hertzbeat_hybrid_collector',
  'opentelemetry_collector',
  'logstash',
  'vector',
  'hertzbeat_host_metrics',
  'hertzbeat_prometheus',
  'hertzbeat_file_logs',
  'fluent_bit',
  'fluentd',
  'syslog',
  'nginx'
] as const;
const backendKeys = [
  ...['hybridTasks', 'direct', 'destination'].map(key => 'instrumentation.v2.directory.' + key),
  ...[
    'hertzbeat_hybrid_collector',
    'hertzbeat_file_logs',
    'hertzbeat_host_metrics',
    'nginx',
    'hertzbeat_prometheus'
  ].map(key => 'instrumentation.v2.directory.task.' + key),
  'instrumentation.field.platformPreview',
  ...directoryGroups.map(group => `instrumentation.v2.directory.group.${group}`),
  ...directorySources.flatMap(source => [
    `instrumentation.v2.directory.source.${source}`,
    `instrumentation.v2.directory.source.${source}_description`
  ]),
  'instrumentation.v2.httpRequired',
  'instrumentation.validation.managedSource',
  'instrumentation.field.prometheusInstance',
  'instrumentation.token.hertzbeat_collectorDescription',
  'instrumentation.token.external_otel_collectorDescription',
  'instrumentation.token.forwardingTitle',
  'instrumentation.token.forwardingHelp',
  'instrumentation.v2.source.quick_start',
  'instrumentation.v2.source.quick_start_description',
  'instrumentation.v2.source.application',
  'instrumentation.v2.source.application_description',
  'instrumentation.v2.source.existing_opentelemetry',
  'instrumentation.v2.source.existing_opentelemetry_description',
  'instrumentation.v2.recipe.opentelemetry_telemetrygen',
  'instrumentation.v2.block.sdk_setup',
  'instrumentation.v2.block.sdk_example',
  'instrumentation.v2.block.sdk_build',
  'instrumentation.v2.block.sdk_run',
  'instrumentation.v2.block.sdk_requirements',
  'instrumentation.v2.guide.ruby_sdk.requirements',
  'instrumentation.v2.guide.rust_sdk.requirements',
  'instrumentation.v2.guide.elixir_sdk.requirements',
  'instrumentation.v2.guide.cpp_sdk.requirements',
  'instrumentation.v2.guide.swift_sdk.requirements',
  'instrumentation.v2.block.install_telemetrygen',
  'instrumentation.v2.block.send_metrics',
  'instrumentation.v2.block.send_logs',
  'instrumentation.v2.block.send_traces',
  'instrumentation.v2.block.cleanup_telemetrygen',
  'instrumentation.v2.block.configure_exporter',
  'instrumentation.v2.block.validate_signals',
  'instrumentation.v2.block.official_source',
  'instrumentation.v2.block.no_persistence',
  'instrumentation.v2.note.telemetrygen_no_persistence',
  'instrumentation.v2.check.detect_scoped_signals',
  'instrumentation.v2.guide.java_spring_boot_zero_code.disable_disable_command',
  'instrumentation.v2.guide.java_java_jar_zero_code.disable_disable_command',
  'instrumentation.location.application_host',
  'instrumentation.location.application_environment',
  'instrumentation.location.application_process',
  'instrumentation.location.container_definition',
  'instrumentation.location.hertzbeat_ui',
  'instrumentation.location.otel_collector',
  'instrumentation.location.hertzbeat_collector',
  'instrumentation.location.logstash',
  'instrumentation.location.vector',
  'instrumentation.v2.block.configure_environment',
  'instrumentation.v2.block.configure_source',
  'instrumentation.v2.block.restart_source',
  'instrumentation.v2.block.start_managed',
  'instrumentation.v2.note.standalone_collector',
  'instrumentation.v2.guide.dotnet_aspnet_core_zero_code.container_container_config',
  'instrumentation.v2.guide.dotnet_aspnet_core_zero_code.disable_disable_command',
  'instrumentation.v2.guide.generic_generic_sdk_preview.container_official_sdk_container_template',
  'instrumentation.v2.guide.generic_generic_sdk_preview.disable_official_sdk_disable_template',
  'instrumentation.v2.guide.generic_generic_sdk_preview.install_official_sdk_install_template',
  'instrumentation.v2.guide.generic_generic_sdk_preview.start_official_sdk_start_template',
  'instrumentation.v2.guide.go_ebpf_preview.container_preview_container_config',
  'instrumentation.v2.guide.go_ebpf_preview.disable_preview_disable_command',
  'instrumentation.v2.guide.go_go_generic_sdk.disable_disable_command',
  'instrumentation.v2.guide.nodejs_express_zero_code.disable_disable_command',
  'instrumentation.v2.guide.nodejs_nodejs_zero_code.disable_disable_command',
  'instrumentation.v2.guide.python_django_zero_code.disable_disable_command',
  'instrumentation.v2.guide.python_flask_zero_code.disable_disable_command',
  'instrumentation.v2.note.restart_source',
  'instrumentation.v2.block.configure_logstash',
  'instrumentation.v2.block.start_logstash',
  'instrumentation.v2.block.start_collector',
  'instrumentation.v2.block.install_contrib',
  'instrumentation.v2.block.install_vector',
  'instrumentation.v2.block.start_vector',
  'instrumentation.v2.note.vector_checkpoints',
  'instrumentation.location.fluent_bit',
  'instrumentation.location.fluentd',
  'instrumentation.location.nginx',
  'instrumentation.location.syslog',
  'instrumentation.v2.block.configure_fluent_bit',
  'instrumentation.v2.block.configure_fluentd',
  'instrumentation.v2.block.start_sender',
  'instrumentation.v2.block.send_log_line',
  'instrumentation.v2.block.send_syslog',
  'instrumentation.v2.note.external_logs',
  'instrumentation.v2.note.fluent_bit',
  'instrumentation.v2.note.fluentd',
  'instrumentation.v2.note.nginx',
  'instrumentation.v2.note.syslog',
  'instrumentation.v2.note.logstash_bridge',
  'instrumentation.location.external'
] as const;

describe('instrumentation v2 locale contract', () => {
  it('keeps the v2 structure identical across all supported locales', () => {
    const expected = flatten(en.instrumentation.v2);
    Object.values(locales).forEach(locale => expect(flatten(locale.instrumentation.v2)).toEqual(expected));
    Object.values(locales).forEach(locale => {
      expect(flatten(locale.instrumentation.detection)).toEqual(flatten(en.instrumentation.detection));
      expect(locale.instrumentation.action.newDetection).not.toBe(locale.instrumentation.action.retryDetection);
    });
  });

  it('keeps startup instructions and troubleshooting complete with the same substitutions', () => {
    for (const section of ['launch', 'setup', 'instructions', 'help'] as const) {
      const keys = flatten(en.instrumentation[section]);
      for (const [localeName, locale] of Object.entries(locales)) {
        expect(flatten(locale.instrumentation[section]), localeName).toEqual(keys);
        for (const key of keys) {
          const path = `instrumentation.${section}.${key}`;
          const value = String(lookup(locale, path));
          expect(value.trim(), path).not.toBe('');
          const substitutions = (text: string) => text.match(/\{\{[a-zA-Z.]+\}\}/g)?.sort() ?? [];
          expect(substitutions(value), localeName + ' ' + path).toEqual(substitutions(String(lookup(en, path))));
        }
      }
    }
  });

  it('localizes every backend-owned source and guidance key', () => {
    Object.entries(locales).forEach(([localeName, locale]) => {
      expect(JSON.stringify(lookup(locale, 'instrumentation.v2.directory')), localeName).not.toMatch(
        /arm64|amd64|aarch64|x86_64/i
      );
      expect(lookup(locale, 'instrumentation.v2.directory.source.syslog_description')).toMatch(/127\.0\.0\.1:15514/);
      expect(lookup(locale, 'instrumentation.v2.directory.source.syslog_description')).toMatch(
        /OpenTelemetry Collector Contrib/
      );
      backendKeys.forEach(key => {
        const value = lookup(locale, key);
        expect(value, `${localeName}: ${key}`).toBeTypeOf('string');
        expect(String(value).trim(), `${localeName}: ${key}`).not.toBe('');
        expect(value, `${localeName}: ${key}`).not.toBe(key);
      });
    });
  });

  it('guides each Linux path through preparation, first traffic and diagnosis in every locale', () => {
    const routes = [
      'hybrid',
      'host',
      'scrape',
      'file',
      'nginx',
      'collector',
      'quick',
      'vector',
      'logstash',
      'fluentBit',
      'fluentd',
      'syslog',
      'java',
      'spring',
      'node',
      'express',
      'dotnet',
      'go',
      'php',
      'laravel',
      'ruby',
      'rust',
      'elixir',
      'cpp',
      'swift',
      'swiftRelay',
      'django',
      'flask'
    ];
    expect(new Set(routes).size).toBe(28);
    for (const [localeName, locale] of Object.entries(locales)) {
      expect(locale.instrumentation.instructions.prepare.fluentd, localeName).toMatch(/Fluentd 1\.20\.1\b/);
      for (const section of ['instructions.prepare', 'instructions.emit', 'help.source']) {
        for (const route of [...routes, 'preview', 'generic', 'ebpf']) {
          const key = `instrumentation.${section}.${route}`;
          const value = lookup(locale, key);
          expect(value, `${localeName} ${key}`).toEqual(expect.stringMatching(/\S/));
          expect(value).not.toContain('instrumentation.');
        }
      }
      for (const topic of ['producer', 'credentials', 'network', 'scope', 'storage']) {
        for (const step of ['choice', 'step', 'recover']) {
          const key = `instrumentation.help.${step}.${topic}`;
          expect(lookup(locale, key), `${localeName} ${key}`).toEqual(expect.stringMatching(/\S/));
        }
      }
    }
  });

  it('keeps catalog loading failure distinct from missing localized guidance', () => {
    Object.entries(locales).forEach(([localeName, locale]) => {
      const { loadError, unknownGuidance } = locale.instrumentation.v2;
      expect(loadError.trim(), localeName).not.toBe('');
      expect(loadError, localeName).not.toBe(unknownGuidance);
      expect(loadError, localeName).not.toContain('instrumentation.v2');
    });
  });

  it('uses short, task-oriented labels for the guided intake steps', () => {
    expect(en.instrumentation.v2.guided.stage).toEqual({
      source: 'Choose source',
      service: 'Source settings',
      destination: 'Destination & access',
      guide: 'Send & verify'
    });
  });

  it('describes token availability without claiming an existing token was generated', () => {
    expect(en.instrumentation.token.ready).not.toMatch(/generat/i);
    Object.values(locales).forEach(locale => expect(locale.instrumentation.token.ready.trim()).not.toBe(''));
  });
});

function flatten(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value)
    .flatMap(([key, item]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return item && typeof item === 'object' && !Array.isArray(item)
        ? flatten(item as Record<string, unknown>, path)
        : [path];
    })
    .sort();
}

function lookup(value: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((current, segment) => {
    if (!current || typeof current !== 'object' || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[segment];
  }, value);
}
