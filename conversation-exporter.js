(async () => {
  'use strict';

  const controlName = '__exportChatLocal';
  if (window[controlName]) {
    console.warn('Ya hay una exportación local activa.');
    return;
  }
  const abort = new AbortController();
  const control = Object.freeze({ cancel: () => abort.abort() });
  window[controlName] = control;

  const HOST = '[data-app-action-timeline-scroll]';
  const TURN = '[data-turn-key]';
  const UNIT = '[data-chatgpt-search-unit-key]';
  const USER = '[data-user-message-bubble]';
  const RESPONSE = '[data-response-body]';
  const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,255}$/;
  const BUSY = '[aria-busy="true"],[data-is-streaming="true"],[data-message-status="streaming"],[data-message-status="pending"]';
  const OMIT = new Set([
    'script', 'style', 'svg', 'math', 'button', 'input', 'textarea', 'select', 'option',
    'iframe', 'object', 'embed', 'img', 'picture', 'source', 'audio', 'video', 'canvas',
    'template', 'link', 'meta', 'noscript', 'form'
  ]);
  const WRAPPERS = new Set(['div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'figure', 'figcaption']);
  const BLOCKS = new Set([...WRAPPERS, 'p', 'blockquote', 'ul', 'ol', 'table', 'pre', 'hr',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
  const LANG = /^[A-Za-z0-9_+#.-]{1,30}$/;
  const DOWN = 1;
  const UP = 2;
  const TOLERANCE = 2;
  const POLL = 250;
  const QUIET = 750;
  const EDGE_QUIET = 1500;
  const WINDOW_LIMIT = 3250;
  const REGION_RETRIES = 2;
  const FOCUS_LIMIT = 12;

  const started = performance.now();
  const diagnostics = {
    integrityTotal: 'not_verified',
    geometric: { top: false, bottom: false },
    windows: { sampled: 0, stable: 0, empty: 0, exhausted: 0, unsettled: 0 },
    continuity: { state: 'not_assessed', unresolvedRegions: 0 },
    stability: 'not_assessed',
    reconciliation: { matched: null, focusedChecks: 0, discrepancies: 0, unresolved: 0 },
    passes: { descending: {}, ascending: {} },
    restoration: { state: 'not_needed' },
    events: Object.create(null)
  };
  const catalog = new Map();
  const stableGraph = new Map();
  const passEvidence = new Map([
    [DOWN, { observed: new Map(), graph: new Map(), complete: false }],
    [UP, { observed: new Map(), graph: new Map(), complete: false }]
  ]);
  const gaps = [];
  let host, original, anchor, deadline, observer;
  let needsRestore = false, focusRegionsOmitted = 0, runtimeIssue = null;
  let includeSupersededObservations = false;
  let cache = new WeakMap();
  let lastGeometry;
  let nextEntity = 0;
  let nextVariant = 0;
  let nextProgress = started + 15000;

  function note(type, sample) {
    const event = diagnostics.events[type] ??= { count: 0, examples: [] };
    event.count++;
    if (sample !== undefined && event.examples.length < 6) event.examples.push(sample);
  }

  function sanitizeLink(raw) {
    if (!raw || !/^https?:\/\//i.test(raw) || /[\u0000-\u0020\u007f\\]/.test(raw)) return null;
    try {
      const url = new URL(raw);
      if (url.username || url.password || url.origin === location.origin) return null;
      const path = decodeURIComponent(url.pathname);
      if (/[\u0000-\u001f\u007f\\]/.test(path)) return null;
      if (/(?:^|[/;])(?:auth|token|key|apikey|api[_-]key|secret|credential|session|signature|signed|access[_-]token)(?:[/;=]|$)|[A-Za-z0-9_-]{48,}/i.test(path)) return null;
      return url.origin + url.pathname;
    } catch {
      return null;
    }
  }

  function ignored(node) {
    return node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || OMIT.has(node.localName);
  }

  function inertText(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || ignored(node)) return '';
    if (node.localName === 'br') return '\n';
    return Array.from(node.childNodes, inertText).join('');
  }

  function appendInline(result, items) {
    for (const item of items) {
      const last = result.at(-1);
      if (last?.type === 'text' && item.type === 'text') last.text += item.text;
      else result.push(item);
    }
  }

  function inline(node) {
    if (node.nodeType === 3) return node.nodeValue ? [{ type: 'text', text: node.nodeValue }] : [];
    if (node.nodeType !== 1 || ignored(node)) return [];
    if (node.localName === 'br') return [{ type: 'line_break' }];
    if (node.localName === 'code') return [{ type: 'inline_code', text: inertText(node) }];
    const children = [];
    for (const child of node.childNodes) appendInline(children, inline(child));
    if (node.localName !== 'a') return children;
    const raw = node.getAttribute('href');
    const href = sanitizeLink(raw);
    if (raw?.trim() && inertText(node).trim() === raw.trim() && href !== raw) {
      if (!href) return [{ type: 'text', text: '[enlace omitido]' }];
      return [{ type: 'link', href, children: [{ type: 'text', text: href }] }];
    }
    return href ? [{ type: 'link', href, children }] : children;
  }

  function numberAttribute(node, name, fallback, min, max) {
    const raw = node.getAttribute(name);
    if (raw === null || !/^-?\d{1,8}$/.test(raw)) return fallback;
    const value = Number(raw);
    return value >= min && value <= max ? value : fallback;
  }

  function tableRows(table) {
    const rows = [];
    for (const child of table.children) {
      if (child.localName === 'tr') rows.push(child);
      if (['thead', 'tbody', 'tfoot'].includes(child.localName)) {
        rows.push(...Array.from(child.children).filter(row => row.localName === 'tr'));
      }
    }
    return rows.map(row => Array.from(row.children).filter(cell => ['td', 'th'].includes(cell.localName)).map(cell => ({
      header: cell.localName === 'th',
      colSpan: numberAttribute(cell, 'colspan', 1, 1, 1000),
      rowSpan: numberAttribute(cell, 'rowspan', 1, 0, 65534),
      content: blocks(cell)
    })));
  }

  function block(node) {
    const tag = node.localName;
    if (WRAPPERS.has(tag)) return blocks(node);
    if (tag === 'hr') return [{ type: 'separator' }];
    if (tag === 'ul' || tag === 'ol') {
      const ordered = tag === 'ol';
      const list = {
        type: 'list', ordered,
        items: Array.from(node.children).filter(child => child.localName === 'li').map(blocks)
      };
      if (ordered) list.start = numberAttribute(node, 'start', 1, -9999999, 9999999);
      return [list];
    }
    if (tag === 'table') {
      const caption = Array.from(node.children).find(child => child.localName === 'caption');
      const result = { type: 'table', rows: tableRows(node) };
      if (caption) result.caption = blocks(caption);
      return [result];
    }
    if (tag === 'pre') {
      const code = node.querySelector('code');
      const hint = code?.getAttribute('data-language') || node.getAttribute('data-language') ||
        /(?:^|\s)language-([^\s]+)/.exec(code?.getAttribute('class') || '')?.[1];
      return [{ type: 'code', language: hint && LANG.test(hint) ? hint : null, text: inertText(code || node) }];
    }
    if (tag === 'blockquote') return [{ type: 'quote', content: blocks(node) }];
    if (/^h[1-6]$/.test(tag)) return [{ type: 'heading', level: Number(tag[1]), children: inline(node) }];
    return [{ type: 'paragraph', children: inline(node) }];
  }

  function blocks(root) {
    const result = [];
    let pending = [];
    function flush() {
      if (pending.some(item => item.type !== 'text' || item.text.trim())) {
        result.push({ type: 'paragraph', children: pending });
      }
      pending = [];
    }
    for (const child of root.childNodes) {
      if (child.nodeType === 1 && BLOCKS.has(child.localName) && !ignored(child)) {
        flush();
        result.push(...block(child));
      } else {
        appendInline(pending, inline(child));
      }
    }
    flush();
    return result;
  }

  function attachmentLabel(value) {
    const label = (value || '').trim().slice(0, 200);
    return /(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:blob|data|javascript|file):|[\u0000-\u001f\u007f])/i.test(label) ? '' : label;
  }

  function attachmentReferences(unit) {
    const result = [];
    const explicit = '[data-attachment-name],[data-attachment-type],[data-message-attachment]';
    for (const node of unit.querySelectorAll('img,' + explicit)) {
      if (node.closest(UNIT) !== unit) continue;
      if (node.matches(explicit)) {
        // A preview inside an explicit attachment card describes the same reference.
        const label = attachmentLabel(node.getAttribute('data-attachment-name') || node.getAttribute('title'));
        const type = node.getAttribute('data-attachment-type') === 'image' ? 'image_attachment' : 'file_attachment';
        result.push({ type, label: label || null, recovered: false });
      } else if (!node.closest(explicit) && /^(?:archivo adjunto del usuario|user[- ]uploaded (?:file|image)|user attachment)$/i.test(node.getAttribute('alt') || '')) {
        result.push({ type: 'image_attachment', label: attachmentLabel(node.getAttribute('alt')), recovered: false });
      }
    }
    return result;
  }

  function readIdentity(unit) {
    const turn = unit.closest(TURN);
    const turnKey = turn?.getAttribute('data-turn-key');
    const unitKey = unit.getAttribute('data-chatgpt-search-unit-key');
    if (!turn || !ID.test(turnKey ?? '') || !ID.test(unitKey ?? '') || unit.closest(HOST) !== host ||
        turn.closest(HOST) !== host || turn.parentElement?.closest(TURN) || unit.parentElement?.closest(UNIT)) return null;
    const role = unitKey.split(':').at(-1);
    if (!['user', 'assistant'].includes(role)) return null;
    const messageIds = [...new Set((unit.getAttribute('data-chatgpt-search-message-ids') || '').trim().split(/\s+/))];
    if (!messageIds.every(id => ID.test(id))) return null;
    // This sort makes sets of IDs comparable; IDs never define message order.
    messageIds.sort();
    const authorSelector = '[data-message-author-role]';
    const contextualAuthor = unit.closest(authorSelector);
    const authors = new Set(Array.from(unit.querySelectorAll(authorSelector), n => n.getAttribute('data-message-author-role')));
    if (contextualAuthor) authors.add(contextualAuthor.getAttribute('data-message-author-role'));
    if ([...authors].some(author => author !== role)) return null;
    return { role, unitKey, turnKey, messageIds };
  }

  function serialize(unit, role) {
    const bodies = unit.querySelectorAll(USER + ',' + RESPONSE);
    if (bodies.length !== 1 || !bodies[0].matches(role === 'user' ? USER : RESPONSE) ||
        bodies[0].closest(UNIT) !== unit) return null;
    const content = blocks(bodies[0]);
    const attachments = attachmentReferences(unit);
    if (!content.length && !attachments.length) return null;
    const data = { content, attachments };
    return { data, fingerprint: JSON.stringify(data) };
  }

  function observeMutations() {
    if (typeof MutationObserver !== 'function') return;
    function invalidate(records) {
      for (const record of records) {
        const changed = record.target.nodeType === 1 ? record.target : record.target.parentElement;
        const unit = changed?.closest(UNIT);
        if (unit) cache.delete(unit);
        else cache = new WeakMap();
      }
    }
    observer = new MutationObserver(invalidate);
    observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
    return () => invalidate(observer.takeRecords());
  }

  function checkTime() {
    if (abort.signal.aborted) throw 'interrupted';
    if (performance.now() >= deadline) throw 'budget_exhausted';
  }

  function currentHost() {
    if (!host?.isConnected) return false;
    const candidates = document.querySelectorAll(HOST);
    return candidates.length === 1 && candidates[0] === host;
  }

  function checkHost() {
    checkTime();
    if (!currentHost()) throw 'container_changed';
  }

  function wait(ms) {
    checkTime();
    return new Promise(resolve => {
      let timer;
      function finish() {
        clearTimeout(timer);
        abort.signal.removeEventListener('abort', finish);
        resolve();
      }
      abort.signal.addEventListener('abort', finish, { once: true });
      timer = setTimeout(finish, Math.min(ms, deadline - performance.now()));
    }).then(checkTime);
  }

  function geometry() {
    const top = host.scrollTop;
    const height = host.scrollHeight;
    const view = host.clientHeight;
    if (![top, height, view].every(Number.isFinite) || view <= 0 || height < view - TOLERANCE) throw 'invalid_geometry';
    return { top, height, view, max: Math.max(0, height - view) };
  }

  function distanceChange(a, b) {
    return Math.max(Math.abs(a.height - b.height), Math.abs(a.view - b.view));
  }

  function clamp(target, g) {
    return Math.min(g.max, Math.max(0, target));
  }

  function scrollInstant(top) {
    if (typeof host.scrollTo === 'function') host.scrollTo({ top, behavior: 'instant' });
    else host.scrollTop = top;
  }

  function position(target) {
    checkHost();
    const g = geometry();
    const wanted = clamp(target, g);
    if (Math.abs(g.top - wanted) < 0.25) return;
    needsRestore = true;
    scrollInstant(wanted);
  }

  function register(identity, { data, fingerprint }, provisional, top) {
    const key = JSON.stringify([identity.turnKey, identity.role, identity.messageIds]);
    let entity = catalog.get(key);
    if (!entity) {
      entity = { id: ++nextEntity, identity, keys: new Set(), variants: new Map(), positions: new Map() };
      catalog.set(key, entity);
    }
    entity.keys.add(identity.unitKey);
    let variant = entity.variants.get(fingerprint);
    if (!variant) {
      variant = { id: ++nextVariant, data, qualified: false, stable: false, passes: 0, focus: 0,
        lastObserved: 0, firstStable: 0, lastStable: 0, lastDirectionalStable: 0 };
      entity.variants.set(fingerprint, variant);
    }
    variant.qualified ||= !provisional;
    variant.lastObserved = diagnostics.windows.sampled;
    if (!entity.positions.has(0)) entity.positions.set(0, top);
    return { entity, variant, provisional, unitKey: identity.unitKey };
  }

  function recordCoexistence(observations) {
    const provisional = observations.filter(o => o.provisional &&
      ![...o.entity.variants.values()].some(variant => variant.qualified));
    if (!provisional.length) return;
    const turnRole = ({ entity }) => 'turn/' + entity.identity.role + '/' + entity.identity.turnKey;
    const liveKey = ({ unitKey }) => 'key/' + unitKey;
    const index = indexBy(observations, o => [turnRole(o), liveKey(o)]);
    for (const observation of provisional) {
      const { entity } = observation;
      const simultaneous = entity.coobserved ??= new Set();
      // Alias equivalence can become apparent in a later window. Keep the
      // identities seen together, then match against the final replacement peers.
      for (const key of [turnRole(observation), liveKey(observation)]) {
        for (const { entity: peer } of index.get(key)) {
          if (peer !== entity) simultaneous.add(peer.id);
        }
      }
    }
  }

  function sample() {
    checkHost();
    flushMutations?.();
    const g = geometry();
    const geometryChanged = lastGeometry && distanceChange(lastGeometry, g) > TOLERANCE;
    if (geometryChanged) note('geometry_changed', { top: Math.round(g.top) });
    lastGeometry = g;
    if (g.top <= TOLERANCE) diagnostics.geometric.top = true;
    if (g.max - g.top <= TOLERANCE) diagnostics.geometric.bottom = true;
    diagnostics.windows.sampled++;
    const observations = [];
    let invalid = 0;
    for (const unit of host.querySelectorAll(UNIT)) {
      checkTime();
      const identity = readIdentity(unit);
      if (!identity) { invalid++; continue; }
      let data = cache.get(unit);
      if (data === undefined) {
        data = serialize(unit, identity.role);
        if (observer) cache.set(unit, data);
      }
      if (!data) { invalid++; continue; }
      const provisional = !!(unit.closest(BUSY) || unit.querySelector(BUSY));
      observations.push(register(identity, data, provisional, g.top));
    }
    recordCoexistence(observations);
    const empty = observations.length === 0;
    if (empty) diagnostics.windows.empty++;
    const signature = JSON.stringify([g.top, g.height, g.view, invalid, observations.map(
      o => [o.entity.id, o.variant.id, o.unitKey, o.provisional]
    )]);
    return { ...g, observations, invalid, empty, signature, geometryChanged, stable: false };
  }

  function graphNode(graph, id) {
    if (!graph.has(id)) graph.set(id, new Set());
    return graph.get(id);
  }

  function graphWindow(graph, frame) {
    let previous;
    for (const { entity } of frame.observations) {
      graphNode(graph, entity.id);
      if (previous !== undefined && previous !== entity.id) graphNode(graph, previous).add(entity.id);
      previous = entity.id;
    }
  }

  function accept(frame, pass, isFocus) {
    const record = passEvidence.get(pass);
    graphWindow(stableGraph, frame);
    if (record && !isFocus) graphWindow(record.graph, frame);
    for (const { entity, variant } of frame.observations) {
      variant.stable = true;
      variant.firstStable ||= diagnostics.windows.sampled;
      variant.lastStable = diagnostics.windows.sampled;
      if (record && !isFocus) {
        variant.passes |= pass;
        variant.lastDirectionalStable = variant.lastStable;
      }
      if (record && !isFocus) {
        if (!record.observed.has(entity.id)) record.observed.set(entity.id, new Set());
        record.observed.get(entity.id).add(variant.id);
      }
      if (pass) entity.positions.set(pass, frame.top);
    }
    frame.stable = true;
    frame.members = new Set(frame.observations.map(o => o.entity.id));
    diagnostics.windows.stable++;
  }

  async function settle(target, dwell, pass = 0, isFocus = false) {
    const first = performance.now();
    let frame, lastSignature, quietSince;
    let invalid = 0, sawEmpty = false, shifted = false;
    for (;;) {
      frame = sample();
      invalid = Math.max(invalid, frame.invalid);
      sawEmpty ||= frame.empty;
      shifted ||= frame.geometryChanged;
      const now = performance.now();
      checkTime();
      const compatible = !frame.empty && !frame.invalid && frame.observations.every(o => !o.provisional);
      const positioned = target === null || Math.abs(frame.top - clamp(target, frame)) <= TOLERANCE;
      if (!compatible || !positioned || frame.signature !== lastSignature) quietSince = now;
      lastSignature = frame.signature;
      if (compatible && positioned && now - quietSince >= dwell) {
        accept(frame, pass, isFocus);
        break;
      }
      if (now - first >= WINDOW_LIMIT) {
        diagnostics.windows.exhausted++;
        note('settle_timeout', { top: Math.round(frame.top) });
        if (!positioned) note('position_not_settled', { top: Math.round(frame.top) });
        break;
      }
      await wait(POLL);
    }
    if (sawEmpty) note('empty_window', { top: Math.round(frame.top), recovered: frame.stable });
    if (invalid) note('invalid_structure', { countInWindow: invalid, recovered: frame.stable });
    frame.shifted = shifted;
    return frame;
  }

  let flushMutations;

  function overlap(before, after) {
    if (!before?.stable || !after.stable || Math.abs(before.top - after.top) > Math.min(before.view, after.view) * 0.85 + TOLERANCE) return false;
    const previousCommon = [...before.members].filter(id => after.members.has(id));
    if (!previousCommon.length) return false;
    const currentCommon = [...after.members].filter(id => before.members.has(id));
    if (previousCommon.some((id, i) => currentCommon[i] !== id)) return false;
    // New or missing units between two shared anchors warrant a focused check.
    function between(members, common) {
      const list = [...members];
      return list.slice(list.indexOf(common[0]), list.indexOf(common.at(-1)) + 1);
    }
    const oldSlice = between(before.members, previousCommon);
    const newSlice = between(after.members, currentCommon);
    return oldSlice.length === newSlice.length && oldSlice.every((id, i) => newSlice[i] === id);
  }

  async function inspect(target, dwell, pass, isFocus = false) {
    position(target);
    return settle(target, dwell, pass, isFocus);
  }

  async function endpoint(pass, end, positionAtBottom) {
    let frame;
    for (let attempt = 0; attempt <= REGION_RETRIES; attempt++) {
      const target = end === 'top' ? 0 : positionAtBottom;
      frame = await inspect(target, EDGE_QUIET, pass);
      if (frame.stable) return frame;
    }
    note('endpoint_unresolved', { end });
    diagnostics.windows.unsettled++;
    return frame;
  }

  function addGap(before, after) {
    note('discontinuity', { from: Math.round(before.top), to: Math.round(after.top) });
    if (gaps.length < FOCUS_LIMIT) gaps.push({ before, after, resolved: false });
    else focusRegionsOmitted++;
  }

  async function sweep(pass, first) {
    const sign = pass === DOWN ? 1 : -1;
    const record = passEvidence.get(pass);
    let previous = first;
    let stalled = 0;
    for (;;) {
      checkHost();
      if (performance.now() >= nextProgress) {
        console.info('Exportación local v1.1.3 en curso.', pass === DOWN ? 'Descenso.' : 'Ascenso.',
          catalog.size, 'identidades observadas.');
        nextProgress = performance.now() + 15000;
      }
      const boundary = pass === DOWN ? previous.max : 0;
      const atEdge = Math.abs(previous.top - boundary) <= TOLERANCE;
      if (atEdge) {
        // Confirm this position. If the range expands here, cover the extension in overlapping steps.
        const end = await endpoint(pass, pass === DOWN ? 'bottom' : 'top', previous.top);
        if (!overlap(previous, end)) addGap(previous, end);
        if (!end.stable) return end;
        if (Math.abs(end.top - (pass === DOWN ? end.max : 0)) <= TOLERANCE) {
          record.complete = true;
          return end;
        }
        previous = end;
        continue;
      }

      const stride = previous.view * 0.48;
      const target = clamp(previous.top + sign * stride, previous);
      let next = await inspect(target, QUIET, pass);
      const compatible = overlap(previous, next);
      if (!compatible || next.shifted) {
        let bridgePosition;
        for (let attempt = 1; attempt <= REGION_RETRIES; attempt++) {
          const midpoint = previous.top + (target - previous.top) / (attempt + 1);
          if (Math.abs(midpoint - previous.top) <= TOLERANCE) break;
          const bridge = await inspect(midpoint, QUIET, 0, true);
          if (overlap(previous, bridge) && overlap(bridge, next)) {
            bridgePosition = bridge;
            break;
          }
          if (bridge.stable && overlap(previous, bridge) && Math.abs(bridge.top - target) > TOLERANCE) {
            next = await inspect(target, QUIET, pass);
            if (overlap(bridge, next)) {
              bridgePosition = bridge;
              break;
            }
          }
        }
        // The last probe can be away from the destination. Re-anchor before advancing.
        if (Math.abs(geometry().top - next.top) > TOLERANCE) next = await inspect(target, QUIET, pass);
        if (!(bridgePosition && overlap(bridgePosition, next)) &&
            (!overlap(previous, next) || next.shifted)) addGap(previous, next);
      }
      if (!next.stable) diagnostics.windows.unsettled++;
      if ((next.top - previous.top) * sign < 0.25) {
        if (++stalled > REGION_RETRIES) {
          note('no_progress', { top: Math.round(next.top) });
          return next;
        }
      } else {
        stalled = 0;
      }
      previous = next;
    }
  }

  function solve(graph) {
    const inDegree = new Map([...graph.keys()].map(id => [id, 0]));
    for (const edges of graph.values()) for (const to of edges) inDegree.set(to, inDegree.get(to) + 1);
    const ready = [];
    for (const [id, degree] of inDegree) if (!degree) ready.push(id);
    let ambiguous = false;
    const sequence = [];
    for (let index = 0; index < ready.length; index++) {
      if (ready.length - index > 1) ambiguous = true;
      const id = ready[index];
      sequence.push(id);
      for (const to of graph.get(id)) {
        const remaining = inDegree.get(to) - 1;
        inDegree.set(to, remaining);
        if (!remaining) ready.push(to);
      }
    }
    if (sequence.length !== graph.size) return { state: 'contradictory', sequence: [] };
    if (ambiguous) return { state: 'ambiguous', sequence: [] };
    return { state: sequence.length ? 'reconstructed' : 'not_established', sequence };
  }

  function differences() {
    const a = passEvidence.get(DOWN);
    const b = passEvidence.get(UP);
    const entities = new Map([...catalog.values()].map(entity => [entity.id, entity]));
    const differencesById = new Set(), orderConflicts = new Set();
    const missing = new Map();
    for (const id of new Set([...a.observed.keys(), ...b.observed.keys()])) {
      const left = a.observed.get(id);
      const right = b.observed.get(id);
      if (!left || !right) missing.set(id, left ? UP : DOWN);
      if (!left || !right || left.size !== right.size || [...left].some(variant => !right.has(variant))) differencesById.add(id);
    }
    for (const entity of entities.values()) {
      if (!a.observed.has(entity.id) && !b.observed.has(entity.id) &&
          [...entity.variants.values()].some(variant => variant.stable)) {
        missing.set(entity.id, DOWN | UP);
        differencesById.add(entity.id);
      }
    }
    const down = solve(a.graph);
    const up = solve(b.graph);
    for (const [from, edges] of a.graph) {
      for (const to of edges) {
        if (b.graph.get(to)?.has(from)) {
          orderConflicts.add(from);
          orderConflicts.add(to);
        }
      }
    }
    // Compare relative order on common identities when each pass has a unique order.
    if (down.sequence.length && up.sequence.length) {
      const left = down.sequence.filter(id => b.observed.has(id));
      const right = up.sequence.filter(id => a.observed.has(id));
      left.forEach((id, i) => { if (id !== right[i]) { orderConflicts.add(id); orderConflicts.add(right[i]); } });
    }
    for (const id of orderConflicts) differencesById.add(id);
    return { entities, differencesById, missing, orderConflicts, sequenceComparable: !!(down.sequence.length && up.sequence.length), down, up };
  }

  async function reconcile() {
    const diff = differences();
    let remaining = FOCUS_LIMIT;
    const reservedForDifferences = Math.min(6, diff.differencesById.size * 2);
    for (const gap of gaps) {
      if (remaining - reservedForDifferences < 3) break;
      const { before, after } = gap;
      const left = await inspect(before.top, QUIET, 0, true);
      const middle = await inspect((before.top + after.top) / 2, QUIET, 0, true);
      const right = await inspect(after.top, QUIET, 0, true);
      gap.resolved = (!before.stable || overlap(before, left)) && (!after.stable || overlap(after, right)) &&
        overlap(left, middle) && overlap(middle, right);
      remaining -= 3;
      diagnostics.reconciliation.focusedChecks += 3;
    }
    for (const id of diff.differencesById) {
      const entity = diff.entities.get(id);
      const missingPass = diff.missing.get(id);
      note(missingPass === (DOWN | UP) ? 'outside_primary_passes' : 'passes_disagree', id);
      const passes = missingPass === DOWN || missingPass === UP ? [missingPass] : [DOWN, UP];
      for (const pass of passes) {
        if (remaining < 2) break;
        const reference = entity.positions.get(pass) ?? entity.positions.get(pass === DOWN ? UP : DOWN) ?? entity.positions.get(0);
        const g = geometry();
        const sign = pass === DOWN ? 1 : -1;
        const approach = clamp(reference - sign * g.view * 0.25, g);
        const target = approach === reference ? clamp(reference + sign * g.view * 0.2, g) : reference;
        const from = await inspect(approach, QUIET, 0, true);
        diagnostics.reconciliation.focusedChecks++;
        remaining--;
        if (from.stable && (target - from.top) * sign > TOLERANCE) {
          const to = await inspect(target, QUIET, 0, true);
          diagnostics.reconciliation.focusedChecks++;
          remaining--;
          const observations = to.observations.filter(o => o.entity.id === id);
          if (!observations.length || !to.stable) continue;
          if ((to.top - from.top) * sign > TOLERANCE && focalContinuity(from, to, pass, id)) {
            for (const { variant } of observations) {
              variant.focus |= pass;
              variant.lastDirectionalStable = variant.lastStable;
            }
          } else {
            note('focal_continuity_unproven', { observationId: id, direction: pass === DOWN ? 'descending' : 'ascending' });
          }
        }
      }
    }
  }

  function focalContinuity(from, to, pass, targetId) {
    if (!overlap(from, to)) return false;
    const primary = passEvidence.get(pass);
    if (![...from.members].some(id => id !== targetId && to.members.has(id) && primary.observed.has(id))) return false;
    const graph = new Map([...primary.graph].map(([id, edges]) => [id, new Set(edges)]));
    graphWindow(graph, from);
    graphWindow(graph, to);
    return solve(graph).state !== 'contradictory';
  }

  function entityPayload(entity, variant, confidence) {
    const { turnKey, messageIds, role } = entity.identity;
    return {
      observationId: entity.id, role, confidence,
      identity: { turnKey, unitKeys: [...entity.keys], messageIds },
      ...variant.data
    };
  }

  function indexBy(entities, getKeys) {
    const index = new Map();
    for (const entity of entities) {
      for (const key of getKeys(entity)) {
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(entity);
      }
    }
    return index;
  }

  function lastOtherObservation(variants, chosen) {
    let last = 0;
    for (const variant of variants) if (variant !== chosen) last = Math.max(last, variant.lastObserved);
    return last;
  }

  function provisionalReplacement(entity, peers) {
    if ([...peers].some(peer => entity.coobserved?.has(peer.id))) return { reason: 'coexistence' };
    if (peers.size !== 1) return { reason: 'ambiguous_peers' };
    const [peer] = peers;
    const variants = [...peer.variants.values()];
    const stable = variants.filter(variant => variant.stable);
    const [candidate] = stable;
    if (stable.length !== 1 || (candidate.passes | candidate.focus) !== (DOWN | UP)) {
      return { reason: 'no_confirmed_replacement' };
    }
    const lastProvisional = lastOtherObservation(entity.variants.values());
    const lastDivergence = Math.max(lastProvisional, lastOtherObservation(variants, candidate));
    if (candidate.lastDirectionalStable <= lastDivergence) return { reason: 'no_later_confirmation' };
    return { replacementId: peer.id, reconfirmed: lastProvisional >= candidate.firstStable };
  }

  function identify(entities) {
    const unitIndex = indexBy(entities, entity => entity.keys);
    const superseded = new Map();
    for (const entity of entities) {
      if ([...entity.variants.values()].some(variant => variant.qualified)) continue;
      const peers = new Set([...entity.keys].flatMap(key => unitIndex.get(key)));
      peers.delete(entity);
      if (![...peers].some(peer => peer.identity.role === entity.identity.role &&
          peer.identity.turnKey === entity.identity.turnKey)) continue;
      const { reason, replacementId, reconfirmed } = provisionalReplacement(entity, peers);
      if (reason) {
        note('provisional_identity_pending', { observationId: entity.id, reason });
        continue;
      }
      superseded.set(entity.id, replacementId);
      note('provisional_identity_replaced', entity.id);
      if (reconfirmed) note('provisional_identity_reconfirmed', entity.id);
    }

    const active = entities.filter(entity => !superseded.has(entity.id));
    const keys = indexBy(active, entity => entity.keys);
    const ids = indexBy(active, entity => entity.identity.messageIds);
    const conflicts = [];
    for (const [kind, index] of [['shared_unit_key', keys], ['overlapping_message_ids', ids]]) {
      for (const group of index.values()) {
        if (group.length > 1) {
          const observationIds = group.map(entity => entity.id);
          note('identity_conflict', { kind, observationIds: observationIds.slice(0, 6) });
          conflicts.push({ kind, observationIds });
        }
      }
    }
    return { active, conflicts, superseded };
  }

  function assemble() {
    const entities = [...catalog.values()];
    const reconciled = differences();
    const { active, conflicts, superseded } = identify(entities);
    const firm = new Map();
    const unorderedMessages = [];
    const supersededObservations = includeSupersededObservations ? [] : null;
    function saveSuperseded(entity, variant, selectedObservationId, reason) {
      supersededObservations.push({
        selectedObservationId, reason,
        observation: entityPayload(entity, variant, variant.qualified ? 'transient' : 'provisional')
      });
    }
    if (supersededObservations) {
      for (const entity of entities) {
        if (!superseded.has(entity.id)) continue;
        for (const variant of entity.variants.values()) {
          saveSuperseded(entity, variant, superseded.get(entity.id), 'provisional_identity_replaced');
        }
      }
    }
    for (const entity of active) {
      const variants = [...entity.variants.values()];
      const stable = variants.filter(v => v.stable);
      const only = stable.length === 1 ? stable[0] : null;
      const lastDivergence = only ? lastOtherObservation(variants, only) : 0;
      const pending = only && lastDivergence >= only.lastStable;
      if (pending) note('late_divergence_pending', entity.id);
      if (only && !pending) {
        firm.set(entity.id, entityPayload(entity, only, 'stable_observation'));
        if (lastDivergence) {
          note(lastDivergence >= only.firstStable ? 'late_divergence_reconfirmed' : 'transient_version_superseded', entity.id);
          if (supersededObservations) {
            for (const variant of variants) {
              if (variant === only) continue;
              const reason = variant.lastObserved >= only.firstStable ? 'late_divergence_reconfirmed' : 'transient_version_superseded';
              saveSuperseded(entity, variant, entity.id, reason);
            }
          }
        }
        if (entity.keys.size > 1) note('identity_alias', entity.id);
        continue;
      }
      if (!stable.length) note('unconfirmed_message', entity.id);
      if (variants.length === 1) {
        unorderedMessages.push(entityPayload(entity, variants[0], variants[0].qualified ? 'transient' : 'provisional'));
      } else {
        note('content_conflict', entity.id);
        conflicts.push({
          kind: 'incompatible_content', observationIds: [entity.id],
          variants: variants.map(v => entityPayload(entity, v, v.stable ? 'stable_observation' : v.qualified ? 'transient' : 'provisional'))
        });
      }
    }
    const order = solve(stableGraph);
    if (order.state === 'contradictory' || order.state === 'ambiguous') note('precedence_conflict', order.state);
    const constraints = [];
    let remainingConstraints = 0;
    if (order.state !== 'reconstructed' || firm.size !== order.sequence.length || unorderedMessages.length) {
      for (const [from, edges] of stableGraph) {
        for (const to of edges) {
          if (constraints.length < 2048) constraints.push([from, to]);
          else remainingConstraints++;
        }
      }
    }
    const messages = order.sequence.map(id => firm.get(id)).filter(Boolean);
    if (!order.sequence.length) unorderedMessages.push(...firm.values());

    const down = passEvidence.get(DOWN);
    const up = passEvidence.get(UP);
    const compared = down.complete && up.complete;
    const unresolved = [...reconciled.differencesById].filter(id => {
      const entity = reconciled.entities.get(id);
      const missingPass = reconciled.missing.get(id);
      const stable = [...entity.variants.values()].filter(v => v.stable);
      return reconciled.orderConflicts.has(id) || !missingPass || stable.length !== 1 ||
        (stable[0].focus & missingPass) !== missingPass;
    }).length;
    diagnostics.passes.descending = { complete: down.complete, observed: down.observed.size, order: reconciled.down.state };
    diagnostics.passes.ascending = { complete: up.complete, observed: up.observed.size, order: reconciled.up.state };
    diagnostics.reconciliation.sequenceComparable = reconciled.sequenceComparable;
    diagnostics.reconciliation.matched = compared && (reconciled.differencesById.size || reconciled.sequenceComparable) ?
      reconciled.differencesById.size === 0 : null;
    diagnostics.reconciliation.discrepancies = compared ? reconciled.differencesById.size : null;
    diagnostics.reconciliation.unresolved = compared ? unresolved : null;
    diagnostics.continuity.unresolvedRegions = gaps.filter(gap => !gap.resolved).length + focusRegionsOmitted;
    diagnostics.continuity.state = diagnostics.continuity.unresolvedRegions ? 'discontinuities' : compared ? 'observed_only' : 'incomplete';
    diagnostics.stability = active.length === 0 ? 'not_established' :
      active.length === firm.size && !diagnostics.windows.unsettled && !diagnostics.events.settle_timeout ?
        'sampled_stable' : 'unresolved';
    diagnostics.observedIdentities = active.length;
    diagnostics.orderedMessages = messages.length;
    diagnostics.attachments = {
      references: [...messages, ...unorderedMessages, ...conflicts.flatMap(c => c.variants || [])]
        .reduce((count, item) => count + item.attachments.length, 0),
      recovered: 0
    };
    const status = runtimeIssue === 'interrupted' ? 'interrupted' : !active.length ? 'failed' :
      runtimeIssue || !compared || unresolved || diagnostics.continuity.unresolvedRegions ||
      diagnostics.stability !== 'sampled_stable' || order.state !== 'reconstructed' || conflicts.length || unorderedMessages.length ?
        'partial' : 'completed_unverified';
    return {
      version: '1.1.3', status, exportedAt: new Date().toISOString(), diagnostics,
      order: { ...order, constraints, remainingConstraints },
      messages, unorderedMessages, conflicts,
      ...(supersededObservations ? { supersededObservations } : {})
    };
  }

  function locateAnchor(wanted) {
    for (const unit of host.querySelectorAll(UNIT)) {
      const identity = readIdentity(unit);
      if (!identity) continue;
      const bounds = unit.getBoundingClientRect();
      const viewport = host.getBoundingClientRect();
      if (wanted ? JSON.stringify(identity) === wanted.key : bounds.bottom > viewport.top && bounds.top < viewport.bottom) {
        return { key: JSON.stringify(identity), offset: bounds.top - viewport.top };
      }
    }
    return null;
  }

  async function restore() {
    if (!needsRestore) return;
    if (!currentHost()) {
      diagnostics.restoration.state = 'container_unavailable';
      return;
    }
    const pause = () => new Promise(resolve => setTimeout(resolve, POLL * 2));
    const target = clamp(original, geometry());
    if (Math.abs(host.scrollTop - target) > TOLERANCE) {
      scrollInstant(target);
      await pause();
    }
    if (!currentHost()) {
      diagnostics.restoration.state = 'container_unavailable';
      return;
    }
    const seen = anchor && locateAnchor(anchor);
    const offsetChange = seen ? seen.offset - anchor.offset : 0;
    if (seen && Math.abs(offsetChange) > TOLERANCE) {
      scrollInstant(clamp(host.scrollTop + offsetChange, geometry()));
      await pause();
      const recovered = currentHost() && locateAnchor(anchor);
      if (recovered && Math.abs(recovered.offset - anchor.offset) <= TOLERANCE) {
        diagnostics.restoration.state = 'anchor_restored';
        return;
      }
      if (currentHost()) scrollInstant(clamp(original, geometry()));
      await pause();
    } else if (seen && Math.abs(offsetChange) <= TOLERANCE) {
      diagnostics.restoration.state = 'anchor_restored';
      return;
    }
    diagnostics.restoration.state = !currentHost() ? 'container_unavailable' :
      Math.abs(host.scrollTop - target) <= TOLERANCE ? 'coordinate_restored' : 'failed';
  }

  function download(result) {
    const delivery = { state: 'not_attempted', prepared: false, downloadInitiated: false, fileVerified: false };
    if (!result.diagnostics.observedIdentities) return delivery;
    let temporaryURL;
    try {
      const { messages, unorderedMessages, conflicts, supersededObservations, ...metadata } = result;
      const parts = [JSON.stringify(metadata).slice(0, -1)];
      const sections = { messages, unorderedMessages, conflicts };
      if (supersededObservations) sections.supersededObservations = supersededObservations;
      for (const [key, items] of Object.entries(sections)) {
        parts.push(',' + JSON.stringify(key) + ':[');
        items.forEach((item, index) => {
          if (index) parts.push(',');
          parts.push(JSON.stringify(item));
        });
        parts.push(']');
      }
      parts.push('}\n');
      const blob = new Blob(parts, { type: 'application/json;charset=utf-8' });
      delivery.prepared = true;
      delivery.bytes = blob.size;
      temporaryURL = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = temporaryURL;
      link.download = 'CHATGPT_CONVERSACION_' + result.exportedAt.slice(0, 10) + '.json';
      link.click();
      delivery.downloadInitiated = true;
      delivery.state = 'download_initiated_unverified';
    } catch {
      delivery.state = delivery.prepared ? 'download_error' : 'preparation_error';
    } finally {
      if (temporaryURL) {
        const release = () => {
          try { URL.revokeObjectURL(temporaryURL); }
          catch { console.warn('Chrome no confirmó la liberación de la URL temporal.'); }
        };
        if (delivery.downloadInitiated) setTimeout(release, 30000);
        else release();
      }
    }
    return delivery;
  }

  try {
    try {
      const maxMs = window.__exportChatLocalOptions?.maxMs ?? 1800000;
      includeSupersededObservations = window.__exportChatLocalOptions?.includeSupersededObservations === true;
      if (!Number.isSafeInteger(maxMs) || maxMs < 250 || maxMs > 3600000) throw 'invalid_budget';
      deadline = started + maxMs;
      const candidates = document.querySelectorAll(HOST);
      if (candidates.length !== 1) throw 'incompatible_container';
      [host] = candidates;
      if (!/^(?:auto|scroll|overlay)$/.test(getComputedStyle(host).overflowY)) throw 'incompatible_container';
      const initialGeometry = geometry();
      original = initialGeometry.top;
      anchor = locateAnchor();
      flushMutations = observeMutations();
      await settle(null, QUIET);
      if (!catalog.size) {
        note('invalid_structure');
        throw 'no_exportable_message';
      }
      const top = await endpoint(DOWN, 'top');
      const bottom = await sweep(DOWN, top);
      const reverseStart = Math.abs(bottom.max - bottom.top) <= TOLERANCE ?
        await endpoint(UP, 'bottom', bottom.top) : await settle(bottom.top, QUIET, UP);
      await sweep(UP, reverseStart);
      // Reaching the final boundary only constitutes a full pass if it had a valid origin.
      passEvidence.get(DOWN).complete &&= top.stable && top.top <= TOLERANCE;
      passEvidence.get(UP).complete &&= reverseStart.stable && reverseStart.max - reverseStart.top <= TOLERANCE;
      await reconcile();
    } catch (issue) {
      const recognized = new Set(['interrupted', 'budget_exhausted', 'container_changed', 'invalid_geometry',
        'incompatible_container', 'no_exportable_message', 'invalid_budget']);
      runtimeIssue = recognized.has(issue) ? issue : 'capture_error';
      note(runtimeIssue);
    } finally {
      diagnostics.captureMs = Math.round(performance.now() - started);
      try { await restore(); }
      catch { diagnostics.restoration.state = 'failed'; }
      observer?.disconnect();
    }
    const result = assemble();
    const delivery = download(result);
    console.info('Exportación local v1.1.3', result.status, result.diagnostics.observedIdentities,
      'identidades observadas.', delivery.state, 'Restauración:', diagnostics.restoration.state);
    return { result, delivery };
  } finally {
    if (window[controlName] === control) delete window[controlName];
  }
})();
