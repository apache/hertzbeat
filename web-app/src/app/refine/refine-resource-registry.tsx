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
  AlertOutlined,
  ApiOutlined,
  AppstoreOutlined,
  ApartmentOutlined,
  AreaChartOutlined,
  AuditOutlined,
  BranchesOutlined,
  CloudServerOutlined,
  ClusterOutlined,
  ContactsOutlined,
  ControlOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DeploymentUnitOutlined,
  FileTextOutlined,
  DesktopOutlined,
  SafetyCertificateOutlined,
  SafetyOutlined,
  FileSearchOutlined,
  HddOutlined,
  HeartOutlined,
  KeyOutlined,
  LayoutOutlined,
  LineChartOutlined,
  LinkOutlined,
  MailOutlined,
  MessageOutlined,
  MonitorOutlined,
  MutedOutlined,
  NotificationOutlined,
  ExperimentOutlined,
  NumberOutlined,
  RadarChartOutlined,
  RobotOutlined,
  ScanOutlined,
  ScheduleOutlined,
  ShareAltOutlined,
  SettingOutlined,
  StopOutlined,
  TagsOutlined,
  TeamOutlined,
  WarningOutlined
} from '@ant-design/icons';
import type { AccessControlProvider, ResourceProps } from '@refinedev/core';
import type { ReactNode } from 'react';

import { getAppRoute, type AppResourceRouteId } from '@/app/route-registry';
import { monitorNavigationApps, type MonitorApp } from '@/features/monitor/navigation';
import { noticeReceiverResourceName } from '@/features/alert/notice-receiver/refine';
import { noticeRuleResourceName } from '@/features/alert/notice-rule/refine';
import { noticeTemplateResourceName } from '@/features/alert/notice-template';
import { labelResourceName } from '@/features/settings/label/refine';
import { systemConfigResourceName } from '@/features/settings/system-config/refine';
import {
  hasShellRoleAccess,
  readShellResourceMeta,
  type ShellCapability,
  type ShellResourceMeta,
  type ShellTimePolicy
} from '@/layout/shell/shell-navigation-model';
import { buildMonitorListPath } from '@/shared/navigation/app-paths';

import { alertSilenceResourceName } from './resources/alert-silence-data-provider';

type NavigationResource = {
  activePath?: string;
  name: string;
  list?: string;
  create?: string;
  edit?: string;
  show?: string;
  labelKey: string;
  label?: string;
  icon: ReactNode;
  parent?: string;
  navigation?: boolean;
  order: number;
  capability?: ShellCapability;
  dataProviderName?: string;
  timePolicy?: ShellTimePolicy;
  actionTimePolicies?: ShellResourceMeta['actionTimePolicies'];
  requiredRoles?: string[];
};

type RoutedNavigationResource = Omit<NavigationResource, 'name' | 'list' | 'labelKey'> & {
  name?: string;
  list?: string;
  labelKey?: string;
};

const groupResources = [
  navigationResource({
    name: 'shell-basic-monitoring',
    labelKey: 'shell.navigation.basicMonitoring',
    icon: <MonitorOutlined />,
    order: 10
  }),
  navigationResource({
    name: 'shell-application-observability',
    labelKey: 'shell.navigation.applicationObservability',
    icon: <LineChartOutlined />,
    order: 20
  }),
  navigationResource({
    name: 'shell-resources',
    labelKey: 'shell.navigation.resources',
    icon: <ClusterOutlined />,
    order: 30
  }),
  navigationResource({
    name: 'shell-alerting',
    labelKey: 'shell.navigation.alerting',
    icon: <AlertOutlined />,
    order: 40
  }),
  navigationResource({
    name: 'shell-administration',
    labelKey: 'shell.navigation.administration',
    icon: <ControlOutlined />,
    order: 50
  })
];

const translatedMonitorCategories = new Set([
  'bigdata',
  'cache',
  'cn',
  'custom',
  'db',
  'llm',
  'mid',
  'network',
  'os',
  'program',
  'server',
  'service',
  'webserver'
]);
const monitorCategoryOrderStart = 100;
const monitorApplicationOrderStart = 1_000;

const staticRefineResources: ResourceProps[] = [
  ...groupResources,
  routedNavigationResource('dashboard', {
    icon: <DashboardOutlined />,
    order: 5,
    timePolicy: 'none'
  }),
  routedNavigationResource('browser-domain-policies', {
    parent: 'shell-administration',
    icon: <SafetyOutlined />,
    order: 11,
    timePolicy: 'none'
  }),
  routedNavigationResource('browser-sessions', {
    parent: 'shell-administration',
    icon: <DesktopOutlined />,
    order: 9,
    timePolicy: 'none'
  }),
  routedNavigationResource('credentials', {
    parent: 'shell-administration',
    icon: <SafetyCertificateOutlined />,
    order: 8,
    timePolicy: 'none'
  }),
  routedNavigationResource('ai-workspace', {
    icon: <RobotOutlined />,
    order: 6,
    timePolicy: 'none'
  }),
  routedNavigationResource('ai-schedules', {
    navigation: false,
    icon: <ScheduleOutlined />,
    order: 0,
    timePolicy: 'none'
  }),
  routedNavigationResource('monitors', {
    parent: 'shell-basic-monitoring',
    icon: <RadarChartOutlined />,
    order: 10,
    create: getAppRoute('monitor-new').path,
    edit: getAppRoute('monitor-edit').path,
    show: getAppRoute('monitor-detail').path,
    timePolicy: 'none'
  }),
  routedNavigationResource('inspections', {
    parent: 'shell-basic-monitoring',
    icon: <ScanOutlined />,
    order: 25,
    create: getAppRoute('inspection-new').path,
    show: getAppRoute('inspection-detail').path,
    edit: getAppRoute('inspection-edit').path,
    timePolicy: 'none'
  }),
  routedNavigationResource('entities', {
    parent: 'shell-resources',
    icon: <DatabaseOutlined />,
    order: 10,
    show: getAppRoute('entity-detail').path,
    timePolicy: 'none',
    actionTimePolicies: { show: 'global' }
  }),
  routedNavigationResource('topology', {
    parent: 'shell-resources',
    icon: <ApartmentOutlined />,
    order: 20,
    timePolicy: 'global'
  }),
  routedNavigationResource('instrumentation', {
    parent: 'shell-application-observability',
    icon: <ApiOutlined />,
    order: 10,
    timePolicy: 'none'
  }),
  routedNavigationResource('services', {
    parent: 'shell-application-observability',
    icon: <BranchesOutlined />,
    order: 15,
    timePolicy: 'route_owned'
  }),
  routedNavigationResource('explore', {
    parent: 'shell-application-observability',
    icon: <AreaChartOutlined />,
    labelKey: 'explore.signals.metrics',
    order: 20,
    timePolicy: 'route_owned'
  }),
  routedNavigationResource('explore', {
    name: 'explore-logs',
    parent: 'shell-application-observability',
    icon: <FileSearchOutlined />,
    list: `${getAppRoute('explore').path}?signal=logs`,
    activePath: `${getAppRoute('explore').path}?signal=logs`,
    labelKey: 'explore.signals.logs',
    order: 21,
    timePolicy: 'route_owned'
  }),
  routedNavigationResource('explore', {
    name: 'explore-traces',
    parent: 'shell-application-observability',
    icon: <ShareAltOutlined />,
    list: `${getAppRoute('explore').path}?signal=traces`,
    activePath: `${getAppRoute('explore').path}?signal=traces`,
    labelKey: 'explore.signals.traces',
    order: 22,
    timePolicy: 'route_owned'
  }),
  routedNavigationResource('signal-dashboards', {
    parent: 'shell-application-observability',
    icon: <LayoutOutlined />,
    order: 25,
    timePolicy: 'route_owned'
  }),
  routedNavigationResource('alerts', {
    parent: 'shell-alerting',
    icon: <WarningOutlined />,
    order: 10,
    show: getAppRoute('alert-investigation').path,
    timePolicy: 'none',
    actionTimePolicies: { show: 'route_owned' }
  }),
  routedNavigationResource('alert-rules', {
    parent: 'shell-alerting',
    icon: <AuditOutlined />,
    order: 20,
    timePolicy: 'none'
  }),
  routedNavigationResource('alert-groups', {
    parent: 'shell-alerting',
    icon: <TeamOutlined />,
    order: 30,
    timePolicy: 'none'
  }),
  routedNavigationResource('alert-inhibits', {
    parent: 'shell-alerting',
    icon: <StopOutlined />,
    order: 40,
    timePolicy: 'none'
  }),
  routedNavigationResource('alert-silences', {
    name: alertSilenceResourceName,
    parent: 'shell-alerting',
    icon: <MutedOutlined />,
    order: 50,
    dataProviderName: alertSilenceResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource('alert-integrations', {
    parent: 'shell-alerting',
    icon: <LinkOutlined />,
    order: 60,
    timePolicy: 'none'
  }),
  routedNavigationResource('bulletin', {
    parent: 'shell-basic-monitoring',
    icon: <NotificationOutlined />,
    order: 20,
    timePolicy: 'none'
  }),
  routedNavigationResource('settings', {
    navigation: false,
    icon: <SettingOutlined />,
    order: 0,
    timePolicy: 'none'
  }),
  routedNavigationResource('notice-receivers', {
    name: noticeReceiverResourceName,
    parent: 'shell-alerting',
    icon: <ContactsOutlined />,
    order: 70,
    dataProviderName: noticeReceiverResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource(noticeRuleResourceName, {
    parent: 'shell-alerting',
    icon: <ScheduleOutlined />,
    order: 80,
    dataProviderName: noticeRuleResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource(noticeTemplateResourceName, {
    parent: 'shell-alerting',
    icon: <MailOutlined />,
    order: 90,
    dataProviderName: noticeTemplateResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource('message-server', {
    parent: 'shell-alerting',
    icon: <MessageOutlined />,
    order: 100,
    timePolicy: 'none'
  }),
  routedNavigationResource('models', {
    parent: 'shell-administration',
    icon: <ExperimentOutlined />,
    order: 7,
    timePolicy: 'none'
  }),
  routedNavigationResource('shared-variables', {
    parent: 'shell-administration',
    icon: <NumberOutlined />,
    order: 9,
    timePolicy: 'none'
  }),

  routedNavigationResource('tokens', {
    parent: 'shell-administration',
    icon: <KeyOutlined />,
    order: 30,
    dataProviderName: 'tokens',
    timePolicy: 'none'
  }),
  routedNavigationResource('collectors', {
    parent: 'shell-administration',
    icon: <CloudServerOutlined />,
    order: 25,
    timePolicy: 'none'
  }),
  routedNavigationResource('plugins', {
    parent: 'shell-administration',
    icon: <AppstoreOutlined />,
    order: 20,
    timePolicy: 'none'
  }),
  routedNavigationResource('monitor-definitions', {
    parent: 'shell-basic-monitoring',
    icon: <FileTextOutlined />,
    order: 40,
    timePolicy: 'none'
  }),
  routedNavigationResource('system-settings', {
    name: systemConfigResourceName,
    parent: 'shell-administration',
    icon: <SettingOutlined />,
    order: 10,
    dataProviderName: systemConfigResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource('deployment-settings', {
    parent: 'shell-administration',
    icon: <DeploymentUnitOutlined />,
    order: 15,
    timePolicy: 'none'
  }),
  routedNavigationResource('labels', {
    name: labelResourceName,
    parent: 'shell-administration',
    icon: <TagsOutlined />,
    order: 40,
    dataProviderName: labelResourceName,
    timePolicy: 'none'
  }),
  routedNavigationResource('object-store', {
    parent: 'shell-administration',
    icon: <HddOutlined />,
    order: 50,
    dataProviderName: 'object-store',
    timePolicy: 'none'
  }),
  routedNavigationResource('status-management', {
    icon: <HeartOutlined />,
    order: 45,
    timePolicy: 'none'
  })
];

export function buildRefineResources(apps: readonly MonitorApp[] = []): ResourceProps[] {
  return [...staticRefineResources, ...buildMonitorNavigationResources(apps)];
}

export const refineResources = buildRefineResources();

export const shellAccessControlProvider: AccessControlProvider = {
  can: ({ params }) => Promise.resolve(resolveShellAccess(params))
};

function navigationResource(resource: NavigationResource): ResourceProps {
  const shell: ShellResourceMeta = {
    capability: resource.capability ?? 'supported',
    ...(resource.activePath ? { activePath: resource.activePath } : {}),
    ...optionalResourceLabel(resource.label),
    labelKey: resource.labelKey,
    navigation: resource.navigation ?? true,
    order: resource.order,
    timePolicy: resource.timePolicy ?? (resource.parent === 'settings' || !resource.list ? 'none' : 'unknown'),
    ...(resource.requiredRoles ? { requiredRoles: resource.requiredRoles } : {}),
    ...(resource.actionTimePolicies ? { actionTimePolicies: resource.actionTimePolicies } : {})
  };
  return {
    name: resource.name,
    meta: navigationResourceMeta(resource, shell),
    ...navigationResourceRoutes(resource)
  };
}

function navigationResourceMeta(resource: NavigationResource, shell: ShellResourceMeta) {
  return {
    icon: resource.icon,
    shell,
    ...(resource.dataProviderName ? { dataProviderName: resource.dataProviderName } : {}),
    ...(resource.parent ? { parent: resource.parent } : {})
  };
}

function navigationResourceRoutes(resource: NavigationResource) {
  return {
    ...(resource.list ? { list: resource.list } : {}),
    ...(resource.create ? { create: resource.create } : {}),
    ...(resource.edit ? { edit: resource.edit } : {}),
    ...(resource.show ? { show: resource.show } : {})
  };
}

function optionalResourceLabel(label: string | undefined) {
  return label ? { label } : {};
}

function buildMonitorNavigationResources(apps: readonly MonitorApp[]) {
  const visibleApps = monitorNavigationApps(apps);
  const categories = [...new Set(visibleApps.flatMap(app => (app.category ? [app.category] : [])))].sort();
  const categoryResources = categories.map((category, index) =>
    navigationResource({
      name: monitorCategoryResourceName(category),
      ...(translatedMonitorCategories.has(category) ? {} : { label: category }),
      labelKey: `monitor.categories.${category}`,
      icon: <AppstoreOutlined />,
      parent: 'monitors',
      navigation: false,
      order: monitorCategoryOrderStart + index
    })
  );
  const applicationResources = visibleApps.map((app, index) =>
    navigationResource({
      name: monitorAppResourceName(app.value),
      label: app.label ?? app.value,
      labelKey: `monitor.apps.${app.value}`,
      list: buildMonitorListPath({ app: app.value }),
      icon: <MonitorOutlined />,
      parent: app.category ? monitorCategoryResourceName(app.category) : 'monitors',
      navigation: false,
      order: monitorApplicationOrderStart + index,
      timePolicy: 'none'
    })
  );
  return [...categoryResources, ...applicationResources];
}

function monitorCategoryResourceName(category: string) {
  return `monitor-category:${encodeURIComponent(category)}`;
}

function monitorAppResourceName(app: string) {
  return `monitor-app:${encodeURIComponent(app)}`;
}

function routedNavigationResource(routeId: AppResourceRouteId, resource: RoutedNavigationResource) {
  const routeDefinition = getAppRoute(routeId);
  if (!routeDefinition.resource) throw new Error(`Route ${routeId} is not a Refine resource.`);
  return navigationResource({
    ...resource,
    activePath: resource.activePath ?? routeDefinition.path,
    name: resource.name ?? routeDefinition.id,
    list: resource.list ?? routeDefinition.resource.listPath ?? routeDefinition.path,
    labelKey: resource.labelKey ?? routeDefinition.resource.labelKey,
    ...(routeDefinition.resource.requiredRoles ? { requiredRoles: [...routeDefinition.resource.requiredRoles] } : {})
  });
}

export function resolveShellAccess(params: Parameters<AccessControlProvider['can']>[0]['params']) {
  const shell = readShellResourceMeta(params?.resource?.meta?.shell);
  if (!shell || shell.capability !== 'supported') return capabilityDenied(shell);
  const permitted = hasShellRoleAccess(shell, stringRoles(params?.roles));
  return permitted ? { can: true } : { can: false, reason: 'ROLE_REQUIRED' };
}

function capabilityDenied(shell?: ShellResourceMeta) {
  const capability = shell ? shell.capability.toUpperCase() : 'UNKNOWN';
  return { can: false, reason: `CAPABILITY_${capability}` };
}

function stringRoles(value: unknown) {
  return Array.isArray(value) ? value.filter(role => typeof role === 'string') : [];
}
