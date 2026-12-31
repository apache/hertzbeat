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

export { buildQueryJump } from './instrumentation-handoff';

import {
  guideSetup,
  selectedTransport,
  setupReady,
  hasRouteFilter,
  hasExample,
  sharedParameters,
  type SetupDraft
} from './instrumentation-setup';
import { launchModes } from './instrumentation-launch';
import { serviceIdentityReady, selectionFromRecipe, copySelection } from './instrumentation-guided-flow';
import {
  canonicalServiceIdentity,
  type CatalogResponse,
  type DetectionRequest,
  type Recipe,
  type IntakeProfile,
  type IntakeTransport,
  type RenderRequest,
  type Selection,
  type ServiceIdentity,
  type SourceKind
} from './instrumentation-v2-contract';

export type InstrumentationDraft = Omit<Selection, 'sourceKind' | 'recipeId'> & {
  recipeId?: string | undefined;
  sourceKind?: SourceKind | undefined;
  sourceId?: string | undefined;
  parameters?: SetupDraft | undefined;
  transport?: IntakeTransport | undefined;
  intakeProfileId: string;
  service: ServiceIdentity;
};
export type ApplicationQuestion = 'framework' | 'method' | 'environment' | 'platform';
export type InstrumentationStage = 'source' | 'configure';
// Platform affects generated commands, but it is configuration rather than a
// source-discovery question. It is selected inline on the Configure screen.
export const APPLICATION_QUESTIONS: ApplicationQuestion[] = ['framework', 'method', 'environment'];
const RECIPE_DIMENSIONS = ['language', 'framework', 'method', 'environment', 'platform'] as const;

export const emptyDraft = (): InstrumentationDraft => ({
  intakeProfileId: '',
  service: { name: '', namespace: '', environment: '' }
});

export function selectSource(
  catalog: CatalogResponse,
  sourceId: string,
  previous: InstrumentationDraft = emptyDraft()
): InstrumentationDraft {
  const source = catalog.sources.find(item => item.id === sourceId);
  if (!source?.sourceKind || source.support === 'unsupported') {
    throw new Error('Instrumentation source is unavailable');
  }
  const { service, platform, transport, intakeProfileId } = previous;
  const draft: InstrumentationDraft = { service, sourceId, sourceKind: source.sourceKind, intakeProfileId };
  const recipes = sourceRecipes(catalog, draft);
  if (platform && recipes.every(recipe => recipe.platforms.includes(platform))) draft.platform = platform;
  if (transport) draft.transport = transport;
  const recipeIds = recipes.map(recipe => recipe.id);
  const parameters = sharedParameters(recipeIds, previous.parameters);
  if (parameters) draft.parameters = parameters;
  if (source.sourceKind === 'application') return retainServiceInputs(hydrateApplicationDraft(draft, recipes));
  return retainServiceInputs({ ...draft, ...selectionFromRecipe(recipes[0]) });
}

export function retainServiceInputs(draft: InstrumentationDraft) {
  const { recipeId, parameters, environment, service } = draft;
  if (!('endpoint' in service) || hasRouteFilter(recipeId, parameters, environment)) return draft;
  const retained = { ...service };
  delete retained.endpoint;
  return { ...draft, service: retained };
}

export function applicationQuestionOptions(
  catalog: CatalogResponse,
  draft: InstrumentationDraft,
  field: ApplicationQuestion
) {
  const index = APPLICATION_QUESTIONS.indexOf(field);
  const candidates = sourceRecipes(catalog, draft).filter(recipe =>
    APPLICATION_QUESTIONS.slice(0, index).every(parent => recipeHas(recipe, parent, draft[parent]))
  );
  return unique(candidates.flatMap(recipe => recipeValues(recipe, field)));
}

export function answerApplicationQuestion(
  draft: InstrumentationDraft,
  catalog: CatalogResponse,
  field: ApplicationQuestion,
  value: string
) {
  if (!applicationQuestionOptions(catalog, draft, field).includes(value)) {
    throw new Error('Application answer is not available');
  }
  const next = { ...draft, [field]: value };
  delete next.recipeId;
  delete next.platform;
  const dependent = APPLICATION_QUESTIONS.slice(APPLICATION_QUESTIONS.indexOf(field) + 1);
  for (const question of dependent) delete next[question];
  const recipes = sourceRecipes(catalog, next);
  let resolved = hydrateApplicationDraft(next, recipes);
  for (const question of dependent) {
    const answer = draft[question];
    if (answer && !resolved[question] && applicationQuestionOptions(catalog, resolved, question).includes(answer)) {
      resolved = hydrateApplicationDraft({ ...resolved, [question]: answer }, recipes);
    }
  }
  return retainApplicationInputs(draft, catalog, resolved);
}

function retainApplicationInputs(
  draft: InstrumentationDraft,
  catalog: CatalogResponse,
  resolved: InstrumentationDraft
) {
  if (draft.platform && selectedRecipePlatforms(catalog, resolved).includes(draft.platform)) {
    resolved.platform = draft.platform;
  }
  if (!resolved.recipeId) return resolved;
  if (!launchModes(resolved.recipeId, resolved.environment).length && resolved.method !== 'ebpf')
    delete resolved.parameters;
  else if (resolved.parameters?.example && !hasExample(resolved.recipeId, resolved.environment)) {
    resolved.parameters = { ...resolved.parameters, example: false };
  }
  if (
    resolved.parameters?.launch === 'sample' &&
    !launchModes(resolved.recipeId, resolved.environment).includes('sample')
  ) {
    resolved.parameters = { ...resolved.parameters };
    delete resolved.parameters.launch;
  }
  return retainServiceInputs(resolved);
}

export function previousApplicationSelection(draft: InstrumentationDraft, catalog: CatalogResponse) {
  if (!draft.sourceId || draft.sourceKind !== 'application') return clearSourceSelection(draft, catalog);

  // Keep the draft immediately before the last visible choice. Single-option fields are automatic.
  let rebuilt = selectSource(catalog, draft.sourceId);
  let previous: InstrumentationDraft | undefined;
  for (const field of APPLICATION_QUESTIONS) {
    const value = draft[field];
    const options = applicationQuestionOptions(catalog, rebuilt, field);
    if (options.length <= 1 || !value || !options.includes(value)) continue;
    previous = rebuilt;
    rebuilt = answerApplicationQuestion(rebuilt, catalog, field, value);
  }
  return previous ? preserveOnboardingContext(previous, draft) : clearSourceSelection(draft, catalog);
}

function scopedRequest(draft: InstrumentationDraft) {
  validateDraft(draft);
  return {
    schemaVersion: 2 as const,
    ...copySelection(draft),
    intakeProfileId: draft.intakeProfileId,
    service: canonicalServiceIdentity(draft.service)
  };
}

export function buildRenderRequest(draft: InstrumentationDraft, profile?: IntakeProfile): RenderRequest {
  const request = scopedRequest(draft);
  const transport = selectedTransport(request.recipeId, profile, draft.transport);
  const setup = guideSetup(request.recipeId, draft.parameters, transport, draft.environment);
  return Object.keys(setup).length ? { ...request, setup } : request;
}

export function buildDetectionRequest(draft: InstrumentationDraft, startedAt?: number): DetectionRequest {
  const scope = scopedRequest(draft);
  return startedAt === undefined ? scope : { ...scope, startedAt };
}

export function draftReady(draft: InstrumentationDraft) {
  try {
    validateDraft(draft);
    return true;
  } catch {
    return false;
  }
}

function validateDraft(
  draft: InstrumentationDraft
): asserts draft is InstrumentationDraft & { sourceKind: SourceKind; recipeId: string } {
  if (
    !draft.intakeProfileId ||
    !setupReady(draft.recipeId, draft.parameters, draft.environment) ||
    !serviceIdentityReady(draft.service, draft.sourceKind === 'application', draft.recipeId)
  ) {
    throw new Error('Instrumentation context is incomplete');
  }
  if (!draft.sourceKind || !draft.recipeId) throw new Error('Instrumentation selection is required');
  if (draft.sourceKind === 'application' && (!draft.environment || !draft.platform)) {
    throw new Error('Application configuration is incomplete');
  }
}

export function selectedRecipePlatforms(catalog: CatalogResponse, draft: InstrumentationDraft) {
  return catalog.recipes.find(item => item.id === draft.recipeId)?.platforms ?? [];
}

function unique(values: Array<string | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function sourceRecipes(catalog: CatalogResponse, draft: InstrumentationDraft) {
  const recipeIds = catalog.sources.find(source => source.id === draft.sourceId)?.recipeIds ?? [];
  return catalog.recipes.filter(recipe => recipeIds.includes(recipe.id) && recipe.kind === draft.sourceKind);
}

function clearSourceSelection(draft: InstrumentationDraft, catalog: CatalogResponse) {
  const next = preserveOnboardingContext(emptyDraft(), draft);
  // A platform fixed by the old source is not an operator selection for the next one.
  if (!sourceRecipes(catalog, draft).some(recipe => recipe.platforms.length > 1)) delete next.platform;
  return next;
}

function preserveOnboardingContext(selection: InstrumentationDraft, draft: InstrumentationDraft) {
  return {
    ...selection,
    ...(draft.parameters ? { parameters: draft.parameters } : {}),
    ...(draft.platform ? { platform: draft.platform } : {}),
    ...(draft.transport ? { transport: draft.transport } : {}),
    intakeProfileId: draft.intakeProfileId,
    service: draft.service
  };
}

function hydrateApplicationDraft(draft: InstrumentationDraft, recipes: Recipe[]) {
  let next = { ...draft };
  for (const field of RECIPE_DIMENSIONS) {
    if (next[field]) continue;
    const candidates = recipes.filter(recipe =>
      RECIPE_DIMENSIONS.every(parent => !next[parent] || recipeHas(recipe, parent, next[parent]))
    );
    const values = unique(candidates.flatMap(recipe => recipeValues(recipe, field)));
    if (values.length === 1) next = { ...next, [field]: values[0] };
  }
  const matches = recipes.filter(recipe =>
    RECIPE_DIMENSIONS.every(field => !next[field] || recipeHas(recipe, field, next[field]))
  );
  const hasUnresolvedChoice = APPLICATION_QUESTIONS.some(
    field => !next[field] && unique(matches.flatMap(recipe => recipeValues(recipe, field))).length > 1
  );
  if (matches.length === 1 && !hasUnresolvedChoice) return { ...next, recipeId: matches[0]!.id };
  return next;
}

function recipeValues(recipe: Recipe, field: ApplicationQuestion | 'language'): string[] {
  if (field === 'environment') return recipe.environments;
  if (field === 'platform') return recipe.platforms;
  const value = recipe[field];
  return value ? [value] : [];
}

function recipeHas(recipe: Recipe, field: ApplicationQuestion | 'language', value: string | undefined) {
  return Boolean(value && recipeValues(recipe, field).includes(value));
}
