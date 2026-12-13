'use strict';

const REPO = 'chillyconcane/agridoc-intern';
const API = 'https://api.github.com';
const TOKEN_KEY = 'agridoc.token';

const state = {
  token: '',
  user: null,
  branch: '',
  view: 'drafts',
  configs: { feeds: null, rubriken: null, topic: null, workflow: '' },
  drafts: [],
  selected: null,
  regionFilter: '',
  runs: [],
  commits: [],
  busy: false
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
function attr(value) { return esc(value); }
function fmtDate(value) {
  if (!value) return '—';
  try { return new Date(value).toLocaleString('de-AT', { dateStyle: 'short', timeStyle: 'short' }); }
  catch { return value; }
}
function formatWhen(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return String(value || '');
  return match[3] + '.' + match[2] + '. ' + match[4] + ':' + match[5];
}

function scheduleInputValue(value) {
  const match = String(value || '').match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/);
  return match ? match[1] : '';
}

function stripHtml(html) {
  let text = String(html || '');
  // Zweimal: einmal maskiert gespeichertes HTML wird erst durch das Auflösen der
  // Entities sichtbar und muss dann noch als Tag verschwinden.
  for (let pass = 0; pass < 3; pass += 1) {
    text = text
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[!\/]?[a-zA-Z][^>]*>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }
  return text.replace(/\s+/g, ' ').trim();
}
function b64encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  bytes.forEach((b) => { binary += String.fromCharCode(b); });
  return btoa(binary);
}
function b64decode(text) {
  const binary = atob(String(text || '').replace(/\s/g, ''));
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function cleanDraft(draft) {
  const copy = JSON.parse(JSON.stringify(draft));
  delete copy._sha;
  delete copy._path;
  return copy;
}

function setBanner(message, kind = '') {
  const el = $('#banner');
  if (!message) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.className = 'banner ' + kind;
  el.textContent = message;
  if (kind === 'ok') {
    window.clearTimeout(setBanner._timer);
    setBanner._timer = window.setTimeout(() => { el.hidden = true; }, 6000);
  }
}
function showSetup(message = '') {
  $('#setup').hidden = false;
  $('#tabs').hidden = true;
  $('#views').hidden = true;
  $('#logout').hidden = true;
  $('#user').textContent = '';
  const err = $('#setupError');
  err.hidden = !message;
  err.textContent = message;
}
function showApp() {
  $('#setup').hidden = true;
  $('#tabs').hidden = false;
  $('#views').hidden = false;
  $('#logout').hidden = false;
  $('#user').textContent = state.user ? state.user.login : '';
}
function setBusy(busy) {
  state.busy = busy;
  $$('[data-needs-online]').forEach((button) => {
    button.disabled = busy || !navigator.onLine;
  });
}
function updateOnline() {
  const online = navigator.onLine;
  const badge = $('#online');
  badge.textContent = online ? 'online' : 'offline';
  badge.className = 'badge ' + (online ? 'ok' : 'warn');
  $$('[data-needs-online]').forEach((button) => {
    button.disabled = state.busy || !online;
  });
  if (!online) setBanner('Offline: Speichern und Actions brauchen eine Verbindung.', 'warn');
}

async function api(path, options = {}) {
  if (!navigator.onLine) throw new Error('Online nötig.');
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(state.token ? { Authorization: 'Bearer ' + state.token } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(API + path, { ...options, headers, cache: 'no-store' });
  if (response.status === 401) {
    logout();
    throw new Error('Token ungültig oder abgelaufen.');
  }
  if (!response.ok) {
    const text = await response.text();
    throw new Error(response.status + ' ' + text.slice(0, 400));
  }
  if (response.status === 204) return null;
  return response.json();
}

function contentPath(path) {
  return path.split('/').map((part) => encodeURIComponent(part)).join('/');
}

async function getFile(path, branch = state.branch) {
  const data = await api('/repos/' + REPO + '/contents/' + contentPath(path) + '?ref=' + encodeURIComponent(branch) + '&_=' + Date.now());
  if (Array.isArray(data)) return data;
  return { text: b64decode(data.content), sha: data.sha, path: data.path };
}

async function listDir(path, branch = state.branch) {
  const data = await api('/repos/' + REPO + '/contents/' + contentPath(path) + '?ref=' + encodeURIComponent(branch));
  if (!Array.isArray(data)) return [];
  return data;
}

async function putFile(path, text, message, branch = state.branch) {
  const body = { message, content: b64encode(text), branch };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const current = await getFile(path, branch);
      if (current.sha) body.sha = current.sha;
    } catch (error) {
      if (!/^404/.test(error.message)) throw error;
      delete body.sha;
    }
    try {
      return await api('/repos/' + REPO + '/contents/' + contentPath(path), {
        method: 'PUT',
        body: JSON.stringify(body)
      });
    } catch (error) {
      if (!/^409/.test(error.message)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
    }
  }
  throw new Error('Die Datei wurde inzwischen anders geändert. Seite neu laden und noch einmal speichern.');
}

async function dispatch(workflow, inputs) {
  await api('/repos/' + REPO + '/actions/workflows/' + encodeURIComponent(workflow) + '/dispatches', {
    method: 'POST',
    body: JSON.stringify({ ref: state.branch, inputs })
  });
  setBanner('Action gestartet: ' + workflow + '. Läuft im Hintergrund.', 'ok');
  window.setTimeout(() => { loadStatus().then(render).catch(() => {}); }, 2500);
}

async function pollWorkflow(pattern, reloadDrafts, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await new Promise((resolve) => window.setTimeout(resolve, 5000));
    try { await loadStatus(); } catch (error) { console.warn(error); continue; }
    const run = state.runs.find((candidate) => pattern.test(candidate.name || candidate.path || ''));
    if (run && run.status === 'completed') {
      if (reloadDrafts) { await loadDrafts(); render(); }
      else renderStatus();
      setBanner('Workflow abgeschlossen: ' + (run.conclusion || 'fertig'), run.conclusion === 'success' ? 'ok' : 'warn');
      return run;
    }
  }
  if (reloadDrafts) { await loadDrafts(); render(); }
  setBanner('Workflow läuft noch. Im Status prüfen.', 'warn');
  return null;
}

async function loadConfig(key, path) {
  const file = await getFile(path);
  state.configs[key] = key === 'workflow' ? file.text : JSON.parse(file.text);
  return file;
}
async function loadConfigs() {
  await Promise.all([
    loadConfig('feeds', 'automation/feeds.json'),
    loadConfig('rubriken', 'stil/rubriken.json'),
    loadConfig('topic', 'automation/topic-profile.json'),
    loadConfig('workflow', '.github/workflows/feed-drafts.yml')
  ]);
}
async function loadDrafts() {
  let entries = [];
  try { entries = await listDir('redaktion/drafts'); }
  catch (error) { if (!/404/.test(error.message)) throw error; }
  const files = entries.filter((entry) => entry.type === 'file' && entry.name.endsWith('.json'));
  const drafts = [];
  for (const entry of files) {
    try {
      const file = await getFile(entry.path);
      const draft = JSON.parse(file.text);
      draft._sha = file.sha;
      draft._path = entry.path;
      drafts.push(draft);
    } catch (error) {
      console.warn('Draft nicht lesbar:', entry.path, error);
    }
  }
  drafts.sort((a, b) => (b.draft_id || 0) - (a.draft_id || 0));
  state.drafts = drafts;
  if (state.selected != null && !drafts.some((draft) => draft.draft_id === state.selected)) {
    state.selected = null;
    if (state.view === 'draft') state.view = 'drafts';
  }
}
async function loadStatus() {
  const [runs, commits] = await Promise.all([
    api('/repos/' + REPO + '/actions/runs?per_page=10'),
    api('/repos/' + REPO + '/commits?per_page=5')
  ]);
  state.runs = runs.workflow_runs || [];
  state.commits = commits || [];
}
async function loadAll() {
  setBanner('Lade Repository …');
  await loadConfigs();
  await loadDrafts();
  await loadStatus();
  setBanner('');
  render();
}

function render() {
  if (!state.user) { showSetup(); return; }
  showApp();
  const activeTab = state.view === 'draft' ? 'drafts' : state.view;
  $$('.tab').forEach((button) => button.classList.toggle('active', button.dataset.view === activeTab));
  $$('.view').forEach((view) => { view.hidden = view.id !== 'view-' + state.view; });
  if (state.view === 'drafts') renderDrafts();
  if (state.view === 'draft') renderDraftPage();
  if (state.view === 'feeds') renderFeeds();
  if (state.view === 'rubriken') renderRubriken();
  if (state.view === 'topic') renderTopic();
  if (state.view === 'schedule') renderSchedule();
  if (state.view === 'status') renderStatus();
}

function selectedDraft() {
  return state.drafts.find((draft) => draft.draft_id === state.selected) || null;
}

const ISSUE_HINTS = {
  missing_section: 'Kasten „Was bedeutet das?" anlegen; der Text muss die Folge für den Betrieb enthalten.',
  too_few_paragraphs: 'In Lead, Hintergrund und Einordnung aufteilen, mindestens drei Absätze.',
  paragraph_too_short: 'Absatz ausbauen oder mit dem Nachbarabsatz zusammenführen.',
  sentence_too_long: 'Satz teilen, nicht Wörter streichen.',
  missing_disclaimer: 'Transparenzhinweis am Ende wieder einsetzen.',
  double_space: 'Doppelte Leerzeichen entfernen.',
  space_before_punctuation: 'Leerzeichen vor Satzzeichen entfernen.',
  repeated_word: 'Doppeltes Wort entfernen.',
  address_inconsistent: 'Auf „du" umstellen.',
  forbidden_phrase: 'Floskel streichen oder neutral umschreiben.',
  box_too_long: 'Sätze aus dem Kasten in den Fließtext verschieben oder streichen; höchstens vier.',
  box_too_short: 'Kasten um eine Folge für den Betrieb ergänzen; gedacht sind zwei bis vier Sätze.',
  box_repeats_body: 'Satz steht schon im Fließtext. Im Kasten durch die Folge ersetzen, nicht umformulieren.',
};

function qadBlock(qad) {
  if (!qad) return '<p class="muted">Kein QAD vorhanden. Die Automation muss den Draft mit QAD nach Git schreiben.</p>';
  const issues = Array.isArray(qad.issues) ? qad.issues : [];
  const sources = Array.isArray(qad.sources) ? qad.sources : [];
  const claims = Array.isArray(qad.claims) ? qad.claims : [];
  const region = qad.region || {};
  const regionLabel = [region.jurisdiction || region.region, region.subregion].filter(Boolean).join(' · ') || '—';
  const issueItems = issues.length
    ? issues.map((issue) => '<li><strong>' + esc(issue.severity || issue.level || 'Hinweis') + ':</strong> ' +
        esc(issue.message || issue.text || JSON.stringify(issue)) +
        (issue.where || issue.section ? ' <span class="muted">(' + esc(issue.where || issue.section) + ')</span>' : '') +
        (ISSUE_HINTS[issue.code] ? '<br><span class="muted">' + esc(ISSUE_HINTS[issue.code]) + '</span>' : '') + '</li>').join('')
    : '<li class="muted">Keine Befunde.</li>';
  const sourceItems = sources.length
    ? sources.map((source) => '<li><a href="' + attr(source.url || '#') + '" target="_blank" rel="noopener">' +
        esc(source.title || source.url || 'Quelle') + '</a> <span class="muted">' + esc(source.status || source.publisher || '') + '</span></li>').join('')
    : '<li class="muted">Keine Quellen im QAD.</li>';
  const claimItems = claims.length
    ? claims.map((claim) => '<li>' + esc(claim.claim || claim.text || JSON.stringify(claim)) +
        (claim.status ? ' <span class="muted">(' + esc(claim.status) + ')</span>' : '') + '</li>').join('')
    : '<li class="muted">Keine Aussagen im QAD.</li>';
  return '<div class="qad">' +
    '<div class="qad-grid">' +
      '<div><span>Ergebnis</span><strong>' + esc(qad.review_result || qad.status || '—') + '</strong></div>' +
      '<div><span>Auto-Publish</span><strong>' + (qad.auto_publish_ok ? 'ja' : 'nein') + '</strong></div>' +
      '<div><span>Rubrik</span><strong>' + esc(qad.rubric_label || qad.rubric || '—') + '</strong></div>' +
      '<div><span>Bild</span><strong>' + esc(qad.image_policy || '—') + '</strong></div>' +
      '<div><span>Rechtsraum</span><strong>' + esc(regionLabel) + '</strong></div>' +
      '<div><span>Zuordnung</span><strong>' + esc(region.confidence || '—') + '</strong></div>' +
    '</div>' +
    '<h4>Blocker und Hinweise</h4><ul>' + issueItems + '</ul>' +
    '<h4>Quellen</h4><ul>' + sourceItems + '</ul>' +
    '<h4>Aussagen</h4><ul>' + claimItems + '</ul>' +
    '<details><summary>QAD roh</summary><pre>' + esc(JSON.stringify(qad, null, 2)) + '</pre></details>' +
  '</div>';
}

const TITLE_TAIL_WORDS = new Set('der die das den dem des ein eine einer einem eines und oder aber sowie mit von vom zum zur aus für auf bei nach über unter gegen wegen durch ohne um seit während zwischen im in am ans an als wie dass bis zu bzw je pro'.split(' '));
const TITLE_SEPARATORS = /\s*[|–—-]\s+|[.:]\s+/g;
const TITLE_MIN_STEM = 35;

function titleLimit(draft) {
  const stats = (draft && draft.qad && draft.qad.stats) || {};
  return stats.title_max_chars || 72;
}

function shortenTitle(text, limit) {
  const value = String(text || '').replace(/\s+/g, ' ').trim();
  if (!limit || value.length <= limit) return value;
  const stems = Array.from(value.matchAll(TITLE_SEPARATORS), (match) => value.slice(0, match.index).trim());
  const fitting = stems.filter((stem) => stem.length >= TITLE_MIN_STEM && stem.length <= limit);
  if (fitting.length) return fitting[fitting.length - 1].replace(/[ ,;:–—-]+$/, '');
  const head = value.slice(0, limit);
  const words = head.includes(' ') ? head.slice(0, head.lastIndexOf(' ')).split(' ') : [head];
  while (words.length > 1 && TITLE_TAIL_WORDS.has(words[words.length - 1].toLowerCase().replace(/[.,;:–—-]+$/, ''))) words.pop();
  return words.join(' ').replace(/[ ,;:–—-]+$/, '');
}

function updateTitleCount() {
  const input = $('#draftTitle');
  if (!input) return;
  const limit = titleLimit(selectedDraft());
  const length = input.value.trim().length;
  const counter = $('#titleCount');
  if (counter) {
    counter.textContent = length + '/' + limit;
    counter.classList.toggle('over', length > limit);
  }
  const button = $('#titleShorten');
  if (button) button.disabled = length <= limit;
}

function shortenDraftTitle() {
  const input = $('#draftTitle');
  if (!input) return;
  input.value = shortenTitle(input.value, titleLimit(selectedDraft()));
  updateTitleCount();
}

function boxParts(html) {
  const raw = stripHtml(html);
  const match = raw.match(/Was bedeutet das\?([\s\S]*?)(?:\bQuellen\b|$)/i);
  if (!match) return null;
  const text = match[1].replace(/F(?:ü|ue)r dich bedeutet das:?/i, ' ').replace(/\s+/g, ' ').trim();
  const sentences = (text.match(/[^.!?]+[.!?]+/g) || []).filter((sentence) => sentence.trim());
  return { text, sentences };
}

function boxPreview(html) {
  const box = boxParts(html);
  if (!box) return '<div class="preview"><h3>Kasten „Was bedeutet das?"</h3><p class="muted">Kein Kasten gefunden.</p></div>';
  const count = box.sentences.length;
  const off = count > 4 || count < 2;
  return '<div class="preview"><h3>Kasten „Was bedeutet das?" <span class="count' + (off ? ' over' : '') + '">' +
    count + ' Sätze (2–4)</span></h3><pre class="content-raw">' + esc(box.text) + '</pre>' +
    '<p class="hint">Der Kasten bringt die Folge für den Betrieb und wiederholt keinen Satz aus dem Fließtext.</p></div>';
}

const CARD_W = 1200;
const CARD_H = 630;
const CARD_LEAF = '<svg viewBox="0 0 512 512" width="20" height="20" aria-hidden="true">' +
  '<circle cx="256" cy="256" r="176" fill="#2f5d3a"/>' +
  '<path d="M256 128c-54 0-96 42-96 96 0 72 96 160 96 160s96-88 96-160c0-54-42-96-96-96z" fill="#f6f1e7"/>' +
  '</svg>';

function sanitizeHtml(html) {
  const box = document.createElement('div');
  box.innerHTML = String(html || '');
  box.querySelectorAll('script,style,iframe,object,embed,form,link,meta,base').forEach((node) => node.remove());
  box.querySelectorAll('*').forEach((node) => {
    Array.from(node.attributes).forEach((attribute) => {
      const name = attribute.name.toLowerCase();
      const value = String(attribute.value || '');
      const urlAttribute = name === 'href' || name === 'src' || name === 'xlink:href';
      if (name.indexOf('on') === 0 || (urlAttribute && /^\s*javascript:/i.test(value))) {
        node.removeAttribute(attribute.name);
      }
    });
  });
  return box.innerHTML;
}

function contentPreview(html) {
  return '<div class="content-render">' + sanitizeHtml(html) + '</div>';
}

function cardFields(draft) {
  const titleInput = $('#draftTitle');
  const regionInput = $('#draftSubregion');
  const qad = draft.qad || {};
  const qadRegion = qad.region || {};
  const title = ((titleInput && titleInput.value) || draft.title || '').trim();
  const region = ((regionInput && regionInput.value) || draft.subregion || qadRegion.subregion ||
    draft.region || qadRegion.region || '').trim();
  const rubric = draft.rubric_label || qad.rubric_label || draft.rubric || qad.rubric || 'Meldung';
  return { title, region, rubric };
}

function cardMarkup(fields) {
  return '<div class="karte">' +
    '<p class="kicker">' + esc(fields.rubric) + '</p>' +
    '<h1>' + esc(fields.title) + '</h1>' +
    '<div class="binde"><span class="bar"></span>' +
      '<span class="logochip">' + CARD_LEAF + '</span>' +
      '<span class="region">' + esc(fields.region) + '</span>' +
      '<span class="url">agridoc.help</span>' +
    '</div></div>';
}

function renderCardPreview(draft) {
  const host = $('#cardPreview');
  if (!host || !draft) return;
  host.innerHTML = cardMarkup(cardFields(draft));
  scaleCardPreview();
  requestAnimationFrame(scaleCardPreview);
  if (window.ResizeObserver && host.parentElement) {
    if (state.cardObserver) state.cardObserver.disconnect();
    state.cardObserver = new ResizeObserver(scaleCardPreview);
    state.cardObserver.observe(host.parentElement);
  }
}

function scaleCardPreview() {
  const host = $('#cardPreview');
  const card = host && host.firstElementChild;
  if (!card) return;
  const width = host.clientWidth;
  if (!width) return;
  card.style.transform = 'scale(' + (width / CARD_W) + ')';
}

function draftDetail(draft) {
  if (!draft) return '<div class="card"><p class="muted">Keine Drafts in Git. Die Automation muss Drafts und QAD nach <code>redaktion/drafts/</code> committen.</p></div>';
  const qad = draft.qad || null;
  const region = qad && qad.region ? qad.region : {};
  const regionValue = draft.region || region.region || '';
  const subregionValue = draft.subregion || region.subregion || '';
  const jurisdictionValue = draft.jurisdiction || region.jurisdiction || '';
  const result = qad && qad.review_result ? qad.review_result : (draft.status || '—');
  const ok = qad && qad.auto_publish_ok;
  const scheduled = draft.status === 'scheduled' && draft.scheduled_for;
  const badgeText = scheduled ? 'geplant · ' + formatWhen(draft.scheduled_for) : result;
  return '<article class="card draft-main">' +
    '<div class="card-head"><h2>#' + esc(draft.draft_id) + ' ' + esc(draft.title) + '</h2>' +
      '<span class="badge ' + (scheduled ? 'sched' : ok ? 'ok' : 'warn') + '">' + esc(badgeText) + '</span></div>' +
    '<div class="field"><label for="draftTitle">Titel <span id="titleCount" class="count"></span></label>' +
      '<div class="title-row"><input id="draftTitle" type="text" value="' + attr(draft.title) + '">' +
      '<button class="ghost" type="button" id="titleShorten" data-action="shorten-title">Kürzen</button></div></div>' +
    '<label>Teaser<textarea id="draftExcerpt" rows="3">' + esc(draft.excerpt) + '</textarea></label>' +
    '<div class="region-row">' +
      '<label>Region<select id="draftRegion">' +
        ['', 'AT', 'DE', 'CH', 'EU', 'international'].map((value) => '<option value="' + value + '" ' + (regionValue === value ? 'selected' : '') + '>' + (value || '—') + '</option>').join('') +
      '</select></label>' +
      '<label>Bundesland/Kanton<input id="draftSubregion" type="text" value="' + attr(subregionValue) + '"></label>' +
      '<label>Jurisdiktion<input id="draftJurisdiction" type="text" value="' + attr(jurisdictionValue) + '"></label>' +
    '</div>' +
    '<div class="preview"><h3>Beitragsbild</h3><div id="cardPreview" class="card-preview"></div>' +
      '<p class="hint">Vorschau mit Systemschrift. Das fertige Bild rendert Chromium mit Inter und Logo, 1200 × 630.</p></div>' +
    '<div class="preview"><h3>Inhalt</h3><div id="contentPreview">' + contentPreview(draft.content_html) + '</div>' +
      '<p class="hint">So erscheint der Beitrag. Kasten und Theme-Farben setzt die Website; hier steht der reine Inhalt.</p></div>' +
    '<details class="source"><summary>Quellcode (HTML) bearbeiten</summary>' +
      '<textarea id="draftContent" rows="14">' + esc(draft.content_html) + '</textarea></details>' +
    boxPreview(draft.content_html) +
    qadBlock(qad) +
    '<label>Zeitfreischaltung<input id="draftSchedule" type="datetime-local" value="' + attr(scheduleInputValue(draft.scheduled_for)) + '"></label>' +
    '<p class="hint">Leer heißt sofort. Mit Datum legt WordPress den Beitrag auf diese Zeit an; die Anzeige folgt der Zeitzone der Website.</p>' +
    '<div class="actions">' +
      '<button class="primary" data-action="save-draft" data-needs-online>Speichern (automerge)</button>' +
      '<button class="accent" data-action="publish-draft" data-needs-online>Freischalten</button>' +
      '<button class="ghost" data-action="issue-draft" data-needs-online>Issue anlegen</button>' +
      '<button class="ghost" data-action="entknoten-draft" data-needs-online>Entknoten (KI)</button>' +
      '<button class="ghost" data-action="pr-draft" data-needs-online>PR anlegen</button>' +
      (draft.status === 'published' ? '<button class="danger" data-action="withdraw-draft" data-needs-online>Zurückziehen</button>' : '') +
    '</div>' +
    '<p class="hint">Speichern committet direkt auf <code>' + esc(state.branch) + '</code>. Freischalten ruft die GitHub Action <code>freischalten.yml</code> auf; die Action prüft QAD und veröffentlicht.</p>' +
  '</article>';
}

function renderDrafts() {
  const filter = state.regionFilter;
  const drafts = state.drafts.filter((draft) => {
    if (!filter) return true;
    const region = draft.region || (draft.qad && draft.qad.region && draft.qad.region.region) || '';
    return region === filter;
  });
  const list = drafts.length
    ? drafts.map((draft) => {
        const qad = draft.qad || {};
        const region = draft.region || (qad.region && qad.region.region) || '';
        const subregion = draft.subregion || (qad.region && qad.region.subregion) || '';
        const regionLabel = [region, subregion].filter(Boolean).join(' · ') || '—';
        const ok = qad.auto_publish_ok;
        const scheduled = draft.status === 'scheduled' && draft.scheduled_for;
        const label = scheduled ? 'geplant · ' + formatWhen(draft.scheduled_for) : (qad.review_result || draft.status || '—');
        return '<button class="draft-item" data-action="select-draft" data-id="' + esc(draft.draft_id) + '">' +
          '<span class="draft-id">#' + esc(draft.draft_id) + '</span>' +
          '<span class="draft-title">' + esc(draft.title) + '</span>' +
          '<span class="badge ' + (scheduled ? 'sched' : ok ? 'ok' : 'warn') + '">' + esc(label) + '</span>' +
          '<span class="badge region">' + esc(regionLabel) + '</span>' +
          '<span class="chev">›</span>' +
        '</button>';
      }).join('')
    : '<p class="muted">Keine Drafts in Git.</p>';
  const filterOptions = ['', 'AT', 'DE', 'CH', 'EU', 'international'].map((value) => '<option value="' + value + '" ' + (filter === value ? 'selected' : '') + '>' + (value || 'Alle Regionen') + '</option>').join('');
  $('#view-drafts').innerHTML =
    '<div class="card">' +
      '<div class="card-head"><h2>Beiträge</h2><span class="muted">' + drafts.length + '/' + state.drafts.length + '</span></div>' +
      '<label class="small draft-filter">Region<select id="regionFilter">' + filterOptions + '</select></label>' +
      '<div class="draft-list full">' + list + '</div>' +
      '<p class="hint">Beitrag anklicken: Titel, Teaser, Inhalt und QAD stehen auf einer eigenen Seite.</p>' +
    '</div>';
}

function renderDraftPage() {
  const draft = selectedDraft();
  if (!draft) {
    $('#view-draft').innerHTML = '<div class="card"><p class="muted">Dieser Beitrag liegt nicht im Repository.</p>' +
      '<div class="actions"><button class="ghost" data-action="close-draft">Zur Liste</button></div></div>';
    return;
  }
  $('#view-draft').innerHTML =
    '<div class="page-head">' +
      '<button class="ghost" data-action="close-draft">← Alle Beiträge</button>' +
      '<span class="muted">Beitrag #' + esc(draft.draft_id) + '</span>' +
    '</div>' +
    draftDetail(draft);
  updateTitleCount();
  renderCardPreview(draft);
}

const VIEWS = ['drafts', 'feeds', 'rubriken', 'topic', 'schedule', 'status'];

function route() {
  const draft = location.hash.match(/^#\/draft\/(\d+)/);
  if (draft) { state.selected = Number(draft[1]); state.view = 'draft'; return; }
  const view = (location.hash.match(/^#\/([a-z]+)/) || [])[1];
  if (view && VIEWS.indexOf(view) !== -1) state.view = view;
}

function go(hash, view) {
  state.view = view;
  if (location.hash !== hash) location.hash = hash;
  render();
}

function openDraft(id) {
  state.selected = Number(id);
  go('#/draft/' + Number(id), 'draft');
  window.scrollTo(0, 0);
}

function closeDraft() {
  go('#/drafts', 'drafts');
}

function renderFeeds() {
  const data = state.configs.feeds;
  if (!data) { $('#view-feeds').innerHTML = '<div class="card">Feeds werden geladen …</div>'; return; }
  const rows = (data.feeds || []).map((feed, index) =>
    '<div class="feed-row" data-feed-index="' + index + '">' +
      '<label class="check"><input type="checkbox" data-field="enabled" ' + (feed.enabled ? 'checked' : '') + '> aktiv</label>' +
      '<label>Name<input type="text" data-field="name" value="' + attr(feed.name) + '"></label>' +
      '<label>URL<input type="url" data-field="url" value="' + attr(feed.url) + '"></label>' +
      '<label>Art<select data-field="kind"><option ' + (feed.kind === 'rss' ? 'selected' : '') + '>rss</option><option ' + (feed.kind === 'html' ? 'selected' : '') + '>html</option></select></label>' +
      '<label>Region<input type="text" data-field="region" value="' + attr(feed.region || '') + '"></label>' +
      '<label>Themen<input type="text" data-field="topics" value="' + attr((feed.topics || []).join(', ')) + '"></label>' +
      '<label>Gewicht<input type="number" step="0.1" data-field="weight" value="' + attr(feed.weight == null ? 1 : feed.weight) + '"></label>' +
      '<button class="danger" data-action="remove-feed" data-index="' + index + '">×</button>' +
    '</div>').join('');
  $('#view-feeds').innerHTML =
    '<div class="card">' +
      '<div class="card-head"><h2>Feeds</h2><button class="primary" data-action="save-feeds" data-needs-online>Speichern (automerge)</button></div>' +
      '<p class="hint">' + esc(data.note || '') + ' · Stand ' + esc(data.updated || '—') + '</p>' +
      '<div class="feed-list">' + (rows || '<p class="muted">Keine Feeds.</p>') + '</div>' +
      '<details class="add"><summary>Feed hinzufügen</summary>' +
        '<div class="feed-row">' +
          '<label>ID<input id="newFeedId" type="text" placeholder="kurz-id"></label>' +
          '<label>Name<input id="newFeedName" type="text"></label>' +
          '<label>URL<input id="newFeedUrl" type="url"></label>' +
          '<label>Art<select id="newFeedKind"><option>rss</option><option>html</option></select></label>' +
          '<label>Region<input id="newFeedRegion" type="text" value="AT"></label>' +
          '<label>Themen<input id="newFeedTopics" type="text" placeholder="politik, foerderung"></label>' +
          '<label>Gewicht<input id="newFeedWeight" type="number" step="0.1" value="1"></label>' +
          '<button class="primary" data-action="add-feed">+</button>' +
        '</div>' +
      '</details>' +
      '<div class="actions"><button class="ghost" data-action="trigger-research" data-needs-online>Feeds prüfen</button></div>' +
    '</div>';
}

function renderRubriken() {
  const data = state.configs.rubriken;
  if (!data) { $('#view-rubriken').innerHTML = '<div class="card">Rubriken werden geladen …</div>'; return; }
  const rows = Object.entries(data.rubriken || {}).map(([key, rubric]) =>
    '<div class="rubric-row" data-rubric="' + attr(key) + '">' +
      '<h3>' + esc(rubric.label || key) + '</h3><p>' + esc(rubric.description || '') + '</p>' +
      '<div class="row">' +
        '<label class="check"><input type="checkbox" data-field="auto_publish" ' + (rubric.auto_publish ? 'checked' : '') + '> auto_publish</label>' +
        '<label class="check"><input type="checkbox" data-field="human_review" ' + (rubric.human_review ? 'checked' : '') + '> human_review</label>' +
        '<label class="check"><input type="checkbox" data-field="jurisdiction_required" ' + (rubric.jurisdiction_required ? 'checked' : '') + '> Jurisdiktion nötig</label>' +
        '<label>Bild <select data-field="image_policy">' +
          ['illustration', 'none', 'diagram', 'screenshot'].map((policy) => '<option ' + (rubric.image_policy === policy ? 'selected' : '') + '>' + policy + '</option>').join('') +
        '</select></label>' +
      '</div>' +
    '</div>').join('');
  const base = data.base || {};
  const boxRule = '<p class="hint">Kasten „Was bedeutet das?": ' + esc(base.box_min_sentences || 2) + ' bis ' +
    esc(base.box_max_sentences || 4) + ' Sätze, keine Wiederholung des Fließtexts. Titel ' +
    esc(base.title_max_chars || 72) + ', Teaser ' + esc(base.excerpt_max_chars || 240) + ', Satz höchstens ' +
    esc(base.sentence_max_words || 28) + ' Wörter.</p>';
  $('#view-rubriken').innerHTML =
    '<div class="card"><div class="card-head"><h2>Rubriken</h2><button class="primary" data-action="save-rubriken" data-needs-online>Speichern (automerge)</button></div>' +
      boxRule +
      '<div class="rubric-list">' + rows + '</div></div>';
}

function renderTopic() {
  const data = state.configs.topic;
  if (!data) { $('#view-topic').innerHTML = '<div class="card">Themenprofil wird geladen …</div>'; return; }
  $('#view-topic').innerHTML =
    '<div class="card"><div class="card-head"><h2>Themenprofil</h2><button class="primary" data-action="save-topic" data-needs-online>Speichern (automerge)</button></div>' +
      '<p class="hint">JSON direkt bearbeiten. Wird von der Pipeline für die Relevanzbewertung gelesen.</p>' +
      '<textarea id="topicJson" class="topic-json" rows="24">' + esc(JSON.stringify(data, null, 2)) + '</textarea>' +
    '</div>';
}

function cronFromWorkflow() {
  const match = String(state.configs.workflow || '').match(/-\s*cron:\s*'([^']+)'/);
  return match ? match[1] : '0 5 * * 1';
}
function dryRunFromWorkflow() {
  return /DRY_RUN:\s*\$\{\{\s*github\.event_name\s*==\s*'schedule'\s*\|\|/.test(state.configs.workflow || '');
}

function renderSchedule() {
  const cron = cronFromWorkflow();
  const dryRun = dryRunFromWorkflow();
  $('#view-schedule').innerHTML =
    '<div class="card">' +
      '<div class="card-head"><h2>Zeitplan</h2><button class="primary" data-action="save-schedule" data-needs-online>Speichern (automerge)</button></div>' +
      '<p class="hint">Der Cron läuft in UTC. „Trockenlauf“ heißt: der Zeitplan erzeugt keine WordPress-Entwürfe; „Jetzt aktualisieren“ erzeugt sie manuell.</p>' +
      '<label>Cron<input id="scheduleCron" type="text" value="' + attr(cron) + '" placeholder="0 5 * * 1"></label>' +
      '<label class="check"><input id="scheduleDryRun" type="checkbox" ' + (dryRun ? 'checked' : '') + '> Trockenlauf im Zeitplan</label>' +
      '<div class="actions">' +
        '<button class="accent" data-action="trigger-drafts" data-needs-online>Jetzt aktualisieren (3 Entwürfe)</button>' +
        '<button class="ghost" data-action="trigger-research" data-needs-online>Feeds prüfen</button>' +
        '<button class="ghost" data-action="trigger-initial" data-needs-online>Erstlauf (12 Entwürfe)</button>' +
      '</div>' +
    '</div>';
}

function renderStatus() {
  const runs = state.runs.length
    ? state.runs.map((run) => '<div class="run-row"><span>' + esc(run.name || run.path || 'Workflow') +
        ' <span class="badge ' + (run.conclusion === 'success' ? 'ok' : run.conclusion === 'failure' ? 'err' : '') + '">' +
        esc(run.status || '') + (run.conclusion ? ' / ' + esc(run.conclusion) : '') + '</span></span>' +
        '<span><a href="' + attr(run.html_url) + '" target="_blank" rel="noopener">' + fmtDate(run.created_at) + '</a></span></div>').join('')
    : '<p class="muted">Keine Läufe geladen.</p>';
  const commits = state.commits.length
    ? state.commits.map((commit) => '<div class="commit-row"><span><code>' + esc(commit.sha.slice(0, 7)) + '</code> ' +
        esc((commit.commit && commit.commit.message || '').split('\n')[0]) + '</span>' +
        '<a href="' + attr(commit.html_url) + '" target="_blank" rel="noopener">ansehen</a></div>').join('')
    : '<p class="muted">Keine Commits geladen.</p>';
  $('#view-status').innerHTML =
    '<div class="card"><div class="card-head"><h2>Status</h2><button class="ghost" data-action="refresh-status" data-needs-online>Aktualisieren</button></div>' +
      '<h3>Letzte Läufe</h3><div class="status-list">' + runs + '</div>' +
      '<h3>Letzte Commits</h3><div class="status-list">' + commits + '</div>' +
    '</div>';
}

async function connect() {
  const token = ($('#token').value || '').trim();
  const error = $('#setupError');
  error.hidden = true;
  if (!token) { error.hidden = false; error.textContent = 'Token fehlt.'; return; }
  setBusy(true);
  try {
    state.token = token;
    const user = await api('/user');
    const repo = await api('/repos/' + REPO);
    state.user = user;
    state.branch = repo.default_branch;
    localStorage.setItem(TOKEN_KEY, token);
    await loadAll();
  } catch (e) {
    state.user = null;
    state.token = '';
    localStorage.removeItem(TOKEN_KEY);
    showSetup(e.message);
  } finally {
    setBusy(false);
  }
}

function logout() {
  state.token = '';
  state.user = null;
  state.branch = '';
  state.drafts = [];
  state.selected = null;
  state.runs = [];
  state.commits = [];
  state.configs = { feeds: null, rubriken: null, topic: null, workflow: '' };
  localStorage.removeItem(TOKEN_KEY);
  $('#token').value = '';
  showSetup();
  setBanner('');
}

async function saveDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  draft.title = $('#draftTitle').value.trim();
  draft.excerpt = $('#draftExcerpt').value.trim();
  draft.content_html = $('#draftContent').value;
  draft.region = $('#draftRegion').value;
  draft.subregion = $('#draftSubregion').value.trim();
  draft.jurisdiction = $('#draftJurisdiction').value.trim();
  draft.updated_at = new Date().toISOString();
  const result = await putFile(draft._path, JSON.stringify(cleanDraft(draft), null, 2) + '\n', 'Redaktion: Draft #' + draft.draft_id + ' gespeichert');
  setBanner('Gespeichert: ' + result.commit.sha.slice(0, 7), 'ok');
  await loadDrafts();
  renderDrafts();
}

async function publishDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  const field = $('#draftSchedule');
  const schedule = field && field.value ? field.value : '';
  const when = schedule ? 'am ' + formatWhen(schedule) + ' freischalten' : 'jetzt freischalten';
  if (!window.confirm('Draft #' + draft.draft_id + ' ' + when + '? Die Action prüft QAD und veröffentlicht.')) return;
  await dispatch('freischalten.yml', {
    draft_id: String(draft.draft_id),
    path: 'redaktion/drafts/' + draft.draft_id + '.json',
    schedule
  });
  setBanner(schedule ? 'Freischalten gestartet. Geplant für ' + formatWhen(schedule) + ' …' : 'Freischalten gestartet. Warte auf die Action …', 'ok');
  await pollWorkflow(/freischalten/i, true, 120000);
}

async function entknotenDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  if (!window.confirm('Draft #' + draft.draft_id + ' von der KI reparieren lassen? Die Action startet eine Konversation, prüft danach QAD und committet nur, wenn die Prüfung besteht.')) return;
  await dispatch('redaktion-entknoten.yml', { draft_id: String(draft.draft_id), max: '1' });
  setBanner('Entknoten gestartet. Das dauert einige Minuten …', 'ok');
  await pollWorkflow(/entknoten/i, true, 600000);
}

async function withdrawDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  if (!window.confirm('Draft #' + draft.draft_id + ' zurückziehen? Der Beitrag geht auf Entwurf, die Adresse bleibt bestehen.')) return;
  await dispatch('zurueckziehen.yml', { draft_id: String(draft.draft_id), path: 'redaktion/drafts/' + draft.draft_id + '.json' });
  setBanner('Zurückziehen gestartet. Warte auf die Action …', 'ok');
  await pollWorkflow(/zur(ü|u)ckziehen/i, true, 120000);
}

async function issueDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  const qad = draft.qad || {};
  const issues = (qad.issues || []).map((issue) => '- ' + (issue.severity || 'Hinweis') + ': ' + (issue.message || issue.text || JSON.stringify(issue))).join('\n') || '- keine';
  const sources = (qad.sources || []).map((source) => '- ' + (source.title || source.url || 'Quelle') + ' (' + (source.status || '') + ')').join('\n') || '- keine';
  const body = 'Draft #' + draft.draft_id + ': ' + draft.title + '\n\nQAD: ' + (qad.review_result || '—') + ' / auto_publish_ok: ' + (qad.auto_publish_ok ? 'ja' : 'nein') + '\n\n## Blocker\n' + issues + '\n\n## Quellen\n' + sources + '\n';
  const issue = await api('/repos/' + REPO + '/issues', {
    method: 'POST',
    body: JSON.stringify({ title: 'Freischalten blockiert: #' + draft.draft_id + ' ' + draft.title, body })
  });
  setBanner('Issue #' + issue.number + ' angelegt: ' + issue.html_url, 'ok');
  await loadStatus();
  renderStatus();
}

async function prDraft() {
  const draft = selectedDraft();
  if (!draft) return;
  const branch = 'redaktion/draft-' + draft.draft_id + '-' + Date.now();
  const base = await api('/repos/' + REPO + '/git/ref/heads/' + encodeURIComponent(state.branch));
  await api('/repos/' + REPO + '/git/refs', {
    method: 'POST',
    body: JSON.stringify({ ref: 'refs/heads/' + branch, sha: base.object.sha })
  });
  await putFile(draft._path, JSON.stringify(cleanDraft(draft), null, 2) + '\n', 'Redaktion: Draft #' + draft.draft_id, branch);
  const pr = await api('/repos/' + REPO + '/pulls', {
    method: 'POST',
    body: JSON.stringify({
      title: 'Redaktion: Draft #' + draft.draft_id,
      head: branch,
      base: state.branch,
      body: 'Änderung an Draft #' + draft.draft_id + ' zur Durchsicht.'
    })
  });
  setBanner('PR #' + pr.number + ' angelegt: ' + pr.html_url, 'ok');
  await loadStatus();
  renderStatus();
}

async function saveFeeds() {
  const data = state.configs.feeds;
  if (!data) return;
  data.feeds = Array.from(document.querySelectorAll('[data-feed-index]')).map((row) => {
    const old = data.feeds[Number(row.dataset.feedIndex)] || {};
    const field = (name) => row.querySelector('[data-field="' + name + '"]');
    return {
      ...old,
      enabled: field('enabled').checked,
      name: field('name').value.trim(),
      url: field('url').value.trim(),
      kind: field('kind').value,
      region: field('region').value.trim(),
      topics: field('topics').value.split(',').map((topic) => topic.trim()).filter(Boolean),
      weight: Number(field('weight').value) || 1
    };
  });
  data.updated = new Date().toISOString().slice(0, 10);
  const result = await putFile('automation/feeds.json', JSON.stringify(data, null, 2) + '\n', 'Redaktion: Feeds gespeichert');
  setBanner('Feeds gespeichert: ' + result.commit.sha.slice(0, 7), 'ok');
  await loadConfig('feeds', 'automation/feeds.json');
  renderFeeds();
}

function addFeed() {
  const data = state.configs.feeds;
  if (!data) return;
  const id = $('#newFeedId').value.trim();
  const name = $('#newFeedName').value.trim();
  const url = $('#newFeedUrl').value.trim();
  if (!id || !name || !url) { setBanner('ID, Name und URL sind Pflicht.', 'warn'); return; }
  data.feeds.push({
    id,
    name,
    url,
    kind: $('#newFeedKind').value,
    language: 'de',
    region: $('#newFeedRegion').value.trim(),
    topics: $('#newFeedTopics').value.split(',').map((topic) => topic.trim()).filter(Boolean),
    weight: Number($('#newFeedWeight').value) || 1,
    enabled: true
  });
  renderFeeds();
  setBanner('Feed hinzugefügt. Jetzt „Speichern“ drücken.', 'ok');
}

function removeFeed(index) {
  const data = state.configs.feeds;
  if (!data) return;
  data.feeds.splice(index, 1);
  renderFeeds();
  setBanner('Feed entfernt. Jetzt „Speichern“ drücken.', 'ok');
}

async function saveRubriken() {
  const data = state.configs.rubriken;
  if (!data) return;
  document.querySelectorAll('[data-rubric]').forEach((row) => {
    const key = row.dataset.rubric;
    if (!data.rubriken[key]) return;
    const field = (name) => row.querySelector('[data-field="' + name + '"]');
    data.rubriken[key].auto_publish = field('auto_publish').checked;
    data.rubriken[key].human_review = field('human_review').checked;
    data.rubriken[key].jurisdiction_required = field('jurisdiction_required').checked;
    data.rubriken[key].image_policy = field('image_policy').value;
  });
  const result = await putFile('stil/rubriken.json', JSON.stringify(data, null, 2) + '\n', 'Redaktion: Rubriken gespeichert');
  setBanner('Rubriken gespeichert: ' + result.commit.sha.slice(0, 7), 'ok');
  await loadConfig('rubriken', 'stil/rubriken.json');
  renderRubriken();
}

async function saveTopic() {
  let data;
  try { data = JSON.parse($('#topicJson').value); }
  catch (error) { setBanner('JSON ungültig: ' + error.message, 'err'); return; }
  const result = await putFile('automation/topic-profile.json', JSON.stringify(data, null, 2) + '\n', 'Redaktion: Themenprofil gespeichert');
  state.configs.topic = data;
  setBanner('Themenprofil gespeichert: ' + result.commit.sha.slice(0, 7), 'ok');
}

async function saveSchedule() {
  let text = state.configs.workflow || '';
  const cron = $('#scheduleCron').value.trim();
  const dryRun = $('#scheduleDryRun').checked;
  if (!/^([0-9*\/,\- ]+)$/.test(cron)) { setBanner('Cron ungültig.', 'warn'); return; }
  text = text.replace(/-\s*cron:\s*'[^']+'/, "- cron: '" + cron + "'");
  text = text.replace(/DRY_RUN:\s*\$\{\{[^\n]+\}\}/, 'DRY_RUN: ${{ ' + (dryRun ? "github.event_name == 'schedule' || inputs.dry_run" : 'inputs.dry_run') + ' }}');
  const result = await putFile('.github/workflows/feed-drafts.yml', text, 'Redaktion: Zeitplan gespeichert');
  state.configs.workflow = text;
  setBanner('Zeitplan gespeichert: ' + result.commit.sha.slice(0, 7), 'ok');
  renderSchedule();
}

async function trigger(workflow, inputs, label) {
  if (!window.confirm(label + ' jetzt starten?')) return;
  await dispatch(workflow, inputs);
  if (workflow.includes('feed-research')) {
    await pollWorkflow(/feed-research|Agrar-Feeds/i, false, 90000);
  } else {
    await pollWorkflow(/feed-drafts|Agrar-Beitragsentwürfe/i, true, 180000);
  }
}

async function handleAction(event) {
  const target = event.target.closest('[data-action]');
  if (!target || state.busy) return;
  const action = target.dataset.action;
  if (action === 'shorten-title') { shortenDraftTitle(); return; }
  if (action === 'select-draft') { openDraft(target.dataset.id); return; }
  if (action === 'close-draft') { closeDraft(); return; }
  if (!navigator.onLine) { setBanner('Online nötig.', 'warn'); return; }
  setBusy(true);
  try {
    if (action === 'save-draft') await saveDraft();
    if (action === 'publish-draft') await publishDraft();
    if (action === 'issue-draft') await issueDraft();
    if (action === 'pr-draft') await prDraft();
    if (action === 'withdraw-draft') await withdrawDraft();
    if (action === 'entknoten-draft') await entknotenDraft();
    if (action === 'save-feeds') await saveFeeds();
    if (action === 'add-feed') addFeed();
    if (action === 'remove-feed') removeFeed(Number(target.dataset.index));
    if (action === 'save-rubriken') await saveRubriken();
    if (action === 'save-topic') await saveTopic();
    if (action === 'save-schedule') await saveSchedule();
    if (action === 'trigger-research') await trigger('feed-research.yml', { timeout: '20' }, 'Feeds prüfen');
    if (action === 'trigger-drafts') await trigger('feed-drafts.yml', { dry_run: 'false', max_drafts: '3', max_age_hours: '168', enrich: 'true', initial_import: 'false' }, 'Jetzt aktualisieren (3 Entwürfe)');
    if (action === 'trigger-initial') await trigger('feed-drafts.yml', { dry_run: 'false', max_drafts: '12', max_age_hours: '1440', enrich: 'true', initial_import: 'true' }, 'Erstlauf (12 Entwürfe)');
    if (action === 'refresh-status') { await loadStatus(); renderStatus(); }
  } catch (error) {
    setBanner(error.message, 'err');
  } finally {
    setBusy(false);
  }
}

function bind() {
  $('#connect').addEventListener('click', connect);
  $('#token').addEventListener('keydown', (event) => { if (event.key === 'Enter') connect(); });
  $('#logout').addEventListener('click', logout);
  $('#tabs').addEventListener('click', (event) => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    go('#/' + tab.dataset.view, tab.dataset.view);
  });
  $('#views').addEventListener('click', handleAction);
  $('#views').addEventListener('input', (event) => {
    if (event.target.id === 'draftTitle') updateTitleCount();
    if (event.target.id === 'draftTitle' || event.target.id === 'draftSubregion') renderCardPreview(selectedDraft());
    if (event.target.id === 'draftContent') {
      const host = $('#contentPreview');
      if (host) host.innerHTML = contentPreview(event.target.value);
    }
  });
  $('#views').addEventListener('change', (event) => {
    if (event.target && (event.target.id === 'draftRegion' || event.target.id === 'draftSubregion')) {
      renderCardPreview(selectedDraft());
    }
    if (event.target && event.target.id === 'regionFilter') {
      state.regionFilter = event.target.value;
      renderDrafts();
    }
  });
  window.addEventListener('hashchange', () => { route(); render(); window.scrollTo(0, 0); });
  window.addEventListener('resize', scaleCardPreview);
  window.addEventListener('online', updateOnline);
  window.addEventListener('offline', updateOnline);
}

async function init() {
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  bind();
  route();
  updateOnline();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const token = localStorage.getItem(TOKEN_KEY);
  if (token) {
    $('#token').value = token;
    await connect();
  } else {
    showSetup();
  }
}

document.addEventListener('DOMContentLoaded', init);
