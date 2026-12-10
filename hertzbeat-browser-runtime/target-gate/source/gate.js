'use strict';
// The owner controls this worker only through privileged CDP; there is no web messaging bridge.
(() => {
  const protocol = 'dnr-target-v1';
  const fields = ['principal', 'workspace', 'rootFlowId', 'targetId', 'collectorZone', 'browserSessionId'];
  const fail = () => { throw new Error('DNR_SCOPE_REJECTED'); };
  const plain = value => value && typeof value === 'object' && !Array.isArray(value);
  const exact = (value, keys) => plain(value) && Object.keys(value).length === keys.length && Object.keys(value).every(key => keys.includes(key));
  const decimal = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,18})$/.test(value);
  const ownerOf = value => {
    if (!exact(value, fields) || fields.some(key => typeof value[key] !== 'string' || value[key].length < 1 || value[key].length > 200 || /[\r\n\0]/.test(value[key]))) fail();
    return Object.fromEntries(fields.map(key => [key, value[key]]));
  };
  const originOf = value => {
    if (typeof value !== 'string' || value.length > 512) fail();
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) fail();
    const origin = `${url.protocol}//${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
    if (origin !== value) fail();
    return origin;
  };
  const deadline = value => {
    if (!Number.isSafeInteger(value) || value <= Date.now() || value > Date.now() + 3600000) fail();
    return value;
  };
  const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  let state, closed = false, operation = Promise.resolve(), pending = [];
  const snapshot = () => ({ protocol, status: closed ? 'CLOSED' : state ? 'READY' : 'UNBOUND',
    ...(state ? { owner: state.owner, generation: state.generation, revision: state.revision,
      expiresAt: state.expiresAt, sourceFingerprint: state.sourceFingerprint, origins: [...state.origins] } : {}) });
  const enqueue = action => {
    const result = operation.then(action);
    operation = result.catch(() => {});
    return result;
  };
  const sameScope = input => {
    if (!state || closed || input.protocol !== protocol || input.generation !== state.generation ||
        JSON.stringify(ownerOf(input.owner)) !== JSON.stringify(state.owner) || input.expectedRevision !== state.revision || state.expiresAt <= Date.now()) fail();
  };
  const update = async origins => {
    const current = await chrome.declarativeNetRequest.getSessionRules();
    const addRules = [{ id: 1, priority: 1, action: { type: 'block' }, condition: { regexFilter: '^wss?://', resourceTypes: ['websocket'] } }, ...origins.map((origin, index) => {
      const url = new URL(origin), secure = url.protocol === 'https:', port = url.port || (secure ? '443' : '80');
      const authority = escape(url.hostname) + ((secure && port === '443') || (!secure && port === '80') ? `(?::${port})?` : `:${port}`);
      return { id: 100 + index, priority: 2, action: { type: 'allow' }, condition: {
        regexFilter: `^${secure ? 'wss' : 'ws'}://${authority}/`, isUrlFilterCaseSensitive: false, resourceTypes: ['websocket'],
      } };
    })];
    await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: current.map(rule => rule.id), addRules });
    const actual = await chrome.declarativeNetRequest.getSessionRules();
    const canonical = value => JSON.stringify(value.map(rule => ({ id: rule.id, priority: rule.priority, action: rule.action,
      condition: { regexFilter: rule.condition.regexFilter, isUrlFilterCaseSensitive: rule.condition.isUrlFilterCaseSensitive ?? false, resourceTypes: rule.condition.resourceTypes } })).sort((a,b) => a.id-b.id));
    if (canonical(actual) !== canonical(addRules)) fail();
  };
  const initialize = input => {
    const captured = JSON.parse(JSON.stringify(input));
    return enqueue(async () => {
      if (state || closed || !exact(captured, ['protocol','owner','generation','revision','expiresAt','sourceFingerprint']) || captured.protocol !== protocol || captured.revision !== '0' ||
          !/^[a-f0-9-]{36}$/.test(captured.generation) || !/^[a-f0-9]{64}$/.test(captured.sourceFingerprint)) fail();
      const next = { owner: ownerOf(captured.owner), generation: captured.generation, revision: '0', expiresAt: deadline(captured.expiresAt), sourceFingerprint: captured.sourceFingerprint, origins: [] };
      await update([]); state = next; return snapshot();
    });
  };
  const apply = input => {
    const captured = JSON.parse(JSON.stringify(input));
    return enqueue(async () => {
      if (!exact(captured, ['protocol','owner','generation','expectedRevision','revision','expiresAt','origins'])) fail();
      sameScope(captured);
      if (!decimal(captured.revision) || BigInt(captured.revision) !== BigInt(state.revision) + 1n || deadline(captured.expiresAt) > state.expiresAt ||
          !Array.isArray(captured.origins) || captured.origins.length > 64) fail();
      const origins = [...new Set(captured.origins.map(originOf))].sort();
      await update(origins); state = { ...state, origins, revision: captured.revision, expiresAt: captured.expiresAt }; return snapshot();
    });
  };
  const close = input => {
    const captured = JSON.parse(JSON.stringify(input));
    return enqueue(async () => {
      if (!exact(captured, ['protocol','owner','generation','expectedRevision'])) fail();
      sameScope(captured); await update([]); state.origins = []; closed = true; pending = []; return snapshot();
    });
  };
  chrome.declarativeNetRequest.onRuleMatchedDebug?.addListener(info => {
    if (!state || closed || state.expiresAt <= Date.now() || info.rule.ruleId !== 1 || info.request.type !== 'websocket') return;
    try {
      const url = new URL(info.request.url);
      if (!['ws:', 'wss:'].includes(url.protocol) || url.username || url.password) return;
      const origin = `${url.protocol === 'wss:' ? 'https:' : 'http:'}//${url.hostname}:${url.port || (url.protocol === 'wss:' ? 443 : 80)}`;
      pending = pending.filter(value => value.expiresAt > Date.now());
      if (pending.length < 32 && !pending.some(value => value.origin === origin)) pending.push({ origin, resourceType: 'websocket', observedAt: Date.now(),
        expiresAt: Math.min(state.expiresAt, Date.now()+120000), generation: state.generation });
    } catch { /* Only bounded canonical origin metadata leaves the worker. */ }
  });
  Object.defineProperty(globalThis, '__hertzbeatTargetGate', { value: Object.freeze({ initialize, apply, close, snapshot,
    pending: () => JSON.parse(JSON.stringify(pending.filter(value => value.expiresAt > Date.now()))) }), writable: false, configurable: false });
})();
