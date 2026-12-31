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

import { useState } from 'react';
import { parseLogCalculatedV2 } from '../model/explore-log-calculated-v2';
import { suggestExtraction, type SampleRange } from '../model/extraction-suggestion';
import type { ExtractionEditorParams as Params } from './calculated-extraction-editor-contract';
import { useExtractionValidation } from './use-calculated-extraction-validation';
import { generateExtraction, captureNames, extractionCandidate } from './calculated-extraction-definition';

type Engine = 'regex' | 'grok';
type Pattern = { engine: Engine; pattern: string; names: string[] };
function existingFields(params: Params) {
  return parseLogCalculatedV2(params.raw)?.fields.filter(field => field.id !== params.editingId);
}
function originRanges(origin: Params['origin']): SampleRange[] {
  const range = origin?.extractionSelection;
  return range ? [range] : [];
}
function initialExtraction(params: Params) {
  const field = parseLogCalculatedV2(params.raw)?.fields.find(f => f.id === params.editingId);
  if (field?.kind === 'extraction')
    return {
      engine: field.engine,
      source: field.source,
      pattern: field.pattern,
      names: field.captures.map(c => c.name)
    };
  const origin = params.origin;
  const source = origin?.field.id ?? 'builtin:body';
  if (origin?.extractionSelection !== undefined) {
    const suggestion = suggestExtraction(origin.sample ?? '', originRanges(origin), existingFields(params));
    return { engine: 'regex' as const, source, ...(suggestion ?? { pattern: '', names: [] }) };
  }
  return { engine: 'grok' as const, source, pattern: '', names: [] as string[] };
}

export function useExtractionEditor(params: Params) {
  const [initial] = useState(() => initialExtraction(params));
  const [rule, setRule] = useState<Pattern>(initial);
  const [source, changeSource] = useState(initial.source);
  const [sampleDraft, changeSample] = useState<string>();
  const sample = sampleDraft ?? (params.origin?.field.id === source ? (params.origin.sample ?? '') : '');
  const { engine, pattern, names } = rule;
  const candidate = extractionCandidate(params, engine, source, pattern, names);
  const validation = useExtractionValidation(params, candidate, sample);
  const update = (next: Pattern) => {
    validation.invalidate();
    setRule(next);
  };
  const generation = useGeneration(params, source, sample, engine, !initial.pattern, next => {
    const raw = extractionCandidate(params, next.engine, source, next.pattern, next.names);
    setRule(next);
    void validation.run(true, { candidate: raw, sample });
  });
  const reset = () => {
    validation.invalidate();
    generation.clear();
  };
  return {
    engine,
    source,
    pattern,
    sample,
    candidate: generation.selectionFailed ? undefined : candidate,
    ...validation,
    ...generation,
    generate: () => {
      validation.invalidate();
      generation.generate();
    },
    setEngine: (value: Engine) => {
      generation.clear();
      update({ engine: value, pattern, names: captureNames(value, pattern) });
    },
    setSource: (value: string) => {
      reset();
      changeSource(value);
    },
    setPattern: (value: string) => {
      generation.clear();
      update({ engine, pattern: value, names: captureNames(engine, value) });
    },
    setSample: (value: string) => {
      reset();
      changeSample(value);
    },
    capturePatternMissing: Boolean(pattern.trim()) && names.length === 0
  };
}

function useGeneration(
  params: Params,
  source: string,
  sample: string,
  engine: Engine,
  emptyInitial: boolean,
  apply: (pattern: Pattern) => void
) {
  const tap = params.origin?.extractionSelection;
  const [ranges, setRanges] = useState<SampleRange[]>(emptyInitial ? [] : originRanges(params.origin));
  const [active, select] = useState<SampleRange>();
  const [failed, setFailed] = useState(tap !== undefined && emptyInitial);
  const clear = () => {
    setRanges([]);
    select(undefined);
    setFailed(false);
  };
  const multilineGrok = engine === 'grok' && /[\r\n]/u.test(sample) && !active;
  const generate = () => {
    const fields = existingFields(params);
    const requested = active ? [...ranges, active] : ranges;
    if (requested.length || (engine === 'regex' && tap !== undefined)) {
      const suggested = suggestExtraction(sample, requested, fields);
      if (!suggested) {
        setFailed(true);
        return;
      }
      setFailed(false);
      setRanges(requested);
      select(undefined);
      apply({ engine: 'regex', ...suggested });
      return;
    }
    const full = generateExtraction(engine, sample, source, fields);
    if (full) apply({ engine, pattern: full.pattern, names: [full.name] });
  };
  return {
    generate,
    clear,
    multilineGrok,
    selectionFailed: failed,
    activeSelection: Boolean(active),
    canGenerate: Boolean(sample.trim()) && !multilineGrok,
    select: (range: SampleRange | undefined) => {
      select(range);
      setFailed(false);
    }
  };
}
