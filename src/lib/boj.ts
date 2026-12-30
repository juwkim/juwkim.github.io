type Problem = {
  id: number;
  t: string;
  g: string;
  tf: string;
  ts: number;
  tags: string[];
  l: string;
  m: number;
  ms: number;
  d: string;
  w: 0 | 1;
  s: string;
  r?: number;
};

export type Manifest = {
  total: number;
  writeups_done: number;
  tier_total: Record<string, number>;
  tier_done: Record<string, number>;
  top_tags: [string, number][];
  items: Problem[];
};

type EvolutionRevision = {
  rev: number;
  sha?: string;
  date: string;
  lang: string;
  time_ms?: number;
  memory_kb?: number;
  lines?: number;
  verdict?: string;
  note?: string;
};

type Solution = {
  rel_path: string;
  problem_summary: string;
  input_spec: string;
  output_spec: string;
  code: string;
  code_lines: number;
  writeup?: {
    one_line: string;
    approach: string;
    walkthrough: string[];
    complexity: { time: string; space: string; note?: string };
    code_notes?: string[];
    pitfalls: string[];
  };
  evolution?: {
    summary?: string;
    revisions: EvolutionRevision[];
  };
};

const pageSize = 50;
const languages: Record<string, string> = { python: 'Python', cpp: 'C++', c: 'C', java: 'Java', text: 'Text' };
const wide = matchMedia('(min-width: 1180px)');
const format = (n: number) => n.toLocaleString('ko-KR');
const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const query = byId<HTMLInputElement>('query');
const language = byId<HTMLSelectElement>('language');
const written = byId<HTMLInputElement>('written');
const sort = byId<HTMLSelectElement>('sort');
const page = byId<HTMLInputElement>('page');
const rows = byId('rows');
const reader = byId<HTMLDialogElement>('reader');
const filters = byId<HTMLFormElement>('filters');
const tiers = byId('tiers').querySelectorAll('button');
const expand = byId('expand');
const tags = byId('tags');
const formPages = byId<HTMLFormElement>('pages');
const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replaceAll('_', ' ');
const tagName = (text: string) => text.replace(/\([a-z0-9_]+\)$/, '');

// 옛 기록의 수학(math)과 새 기록의 수학을 합치고, 두 표기 모두 검색한다.
function indexProblems(items: Problem[]) {
  const aliases = new Map<string, string>();
  for (const item of items) {
    for (const name of item.tags) {
      if (name.includes('(')) aliases.set(tagName(name), name);
    }
  }
  return items.map((item) => {
    const topics = item.tags.filter((tag) => tag !== 'Empty').map(tagName);
    const names = topics.map((name) => aliases.get(name) ?? name);
    // 연·월·일이 한 자리인 경우에도 시간순으로 비교할 수 있게 한다.
    const date = item.d.replace(/\d+/g, (n) => n.padStart(2, '0'));
    return { ...item, topics, date, search: normalize([item.t, ...names].join('\n')) };
  });
}

type IndexedProblem = ReturnType<typeof indexProblems>[number];
let all: IndexedProblem[] = [];
let results: IndexedProblem[] = [];
let selected: IndexedProblem | undefined;
let currentPage = 1;
let tier = '';
let topic = '';
let searchTimer: number;
let copyTimer: number;

function setPressed(buttons: NodeListOf<HTMLButtonElement>, value: string) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.value === value));
}

function renderTags(topTags: Manifest['top_tags']) {
  const counts = new Map<string, number>();
  for (const [tag, count] of topTags) {
    if (tag === 'Empty') continue;
    const name = tagName(tag);
    counts.set(name, (counts.get(name) ?? 0) + count);
  }
  tags.replaceChildren(...Array.from(counts).sort((a, b) => b[1] - a[1]).map(([name]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.value = name;
    button.setAttribute('aria-pressed', 'false');
    button.onclick = () => {
      topic = topic === name ? '' : name;
      setPressed(tags.querySelectorAll('button'), topic);
      filter();
    };
    return button;
  }));
}

function rowFor(item: IndexedProblem) {
  const template = byId<HTMLTemplateElement>('row');
  const row = template.content.firstElementChild!.cloneNode(true) as HTMLAnchorElement;
  row.href = '?p=' + item.id;
  row.id = 'problem-' + item.id;
  row.dataset.tier = item.g;
  row.querySelector('.tier')!.textContent = item.tf;
  row.querySelector('.number')!.textContent = '#' + item.id;
  row.querySelector('strong')!.textContent = item.t || '제목 없음';
  row.querySelector<HTMLElement>('.written')!.hidden = !item.w;
  const revised = row.querySelector<HTMLElement>('.revised')!;
  if (item.r && item.r >= 2) {
    revised.textContent = `개선 ${item.r}회`;
    revised.hidden = false;
  } else {
    revised.hidden = true;
  }
  row.querySelector('.topics')!.textContent = item.topics.join(', ') || '—';
  row.querySelector('.lang')!.textContent = languages[item.l];
  row.querySelector('.runtime')!.textContent = format(item.ms) + ' ms';
  if (selected === item) row.setAttribute('aria-current', 'true');
  row.onclick = (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openProblem(item);
  };
  return row;
}

function renderPage(number: number) {
  const start = (number - 1) * pageSize;
  const pages = Math.ceil(results.length / pageSize);
  currentPage = number;
  page.value = String(number);
  page.max = String(pages);
  byId('page-total').textContent = '/ ' + pages;
  byId<HTMLButtonElement>('prev-page').disabled = number <= 1;
  byId<HTMLButtonElement>('next-page').disabled = number >= pages;
  formPages.hidden = pages <= 1;
  byId('columns').hidden = !pages;
  rows.replaceChildren(...results.slice(start, start + pageSize).map(rowFor));
}

function filter() {
  window.clearTimeout(searchTimer);
  const term = normalize(query.value.trim());
  const exactId = /^#\d+$/.test(term) ? Number(term.slice(1)) : null;
  const lang = language.value;
  const onlyWritten = written.checked;
  const order = sort.value;
  results = all.filter((item) => {
    if (tier && tier !== item.g) return false;
    if (lang && lang !== item.l) return false;
    if (topic && !item.topics.includes(topic)) return false;
    if (onlyWritten && !item.w) return false;
    if (exactId !== null) return item.id === exactId;
    return String(item.id).includes(term) || item.search.includes(term);
  });
  results.sort((a, b) => {
    if (order === 'id') return a.id - b.id;
    if (order === 'written' && a.w !== b.w) return b.w - a.w;
    if (order === 'recent' && a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (order === 'revisions') {
      const ra = a.r ?? 1;
      const rb = b.r ?? 1;
      if (ra !== rb) return rb - ra;
    }
    return b.ts - a.ts || a.id - b.id;
  });
  const index = selected ? results.indexOf(selected) : -1;
  if (selected && index < 0) closeReader(false);
  if (selected) updateNavigation(index);
  byId('count').textContent = format(results.length) + '문제';
  byId('empty').hidden = results.length > 0;
  byId('message').textContent = written.checked && !all.some((item) => item.w)
    ? '아직 해설이 작성된 문제가 없습니다.'
    : '조건에 맞는 문제가 없습니다.';
  byId('recover').textContent = '조건 초기화';
  byId('recover').onclick = () => {
    filters.reset();
    query.focus();
  };
  renderPage(index < 0 ? 1 : Math.floor(index / pageSize) + 1);
}

function changePage(number: number) {
  if (selected) closeReader(false);
  renderPage(number);
  byId('workspace').scrollIntoView();
  rows.querySelector('a')?.focus({ preventScroll: true });
}

function updateUrl(id?: number) {
  const url = new URL(location.href);
  if (id) url.searchParams.set('p', String(id));
  else url.searchParams.delete('p');
  history.replaceState(history.state, '', url);
}

function closeReader(restoreFocus = true) {
  if (!selected) return;
  const row = byId('problem-' + selected.id);
  selected = undefined;
  reader.close();
  updateUrl();
  row.removeAttribute('aria-current');
  if (restoreFocus) row.focus();
}

function showReader() {
  if (!reader.open) {
    if (wide.matches) reader.show();
    else reader.showModal();
  }
  reader.scrollTop = 0;
  if (wide.matches) {
    const workspace = byId('workspace');
    if (workspace.getBoundingClientRect().top > 80) workspace.scrollIntoView();
    rows.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  }
}

function updateNavigation(index: number) {
  byId<HTMLButtonElement>('previous').disabled = index === 0;
  byId<HTMLButtonElement>('next').disabled = index === results.length - 1;
}

function move(delta: number) {
  const from = selected ? results.indexOf(selected) : -1;
  const item = results[from + delta];
  if (item) openProblem(item);
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

// 같은 구간으로 연속 이동할 때 진행 중인 요청도 공유한다. 실패한 요청은 다시 받을 수 있게 한다.
type Bucket = Record<number, Solution>;
const buckets = new Map<string, Promise<Bucket>>();
function getBucket(id: number) {
  const key = String(Math.floor(id / 1000)).padStart(2, '0');
  if (!buckets.has(key)) {
    buckets.set(key, fetchJson<Bucket>(`/boj-data/bucket_${key}.json`).catch((error) => {
      buckets.delete(key);
      throw error;
    }));
  }
  return buckets.get(key)!;
}

async function openProblem(item: IndexedProblem) {
  const index = results.indexOf(item);
  const target = Math.floor(index / pageSize) + 1;
  selected = item;
  updateUrl(item.id);
  if (currentPage !== target) renderPage(target);
  rows.querySelector('[aria-current]')?.removeAttribute('aria-current');
  byId('problem-' + item.id).setAttribute('aria-current', 'true');
  updateNavigation(index);
  reader.dataset.tier = item.g;
  byId('tier').textContent = item.tf;
  byId('number').textContent = '#' + item.id;
  byId('title').textContent = item.t || '제목 없음';
  byId<HTMLAnchorElement>('official').href = 'https://www.acmicpc.net/problem/' + item.id;
  byId('source').hidden = true;
  byId('lang').textContent = languages[item.l];
  byId('time').textContent = format(item.ms) + ' ms';
  byId('memory').textContent = format(item.m) + ' KB';
  byId('submitted').textContent = item.d.split(' ').slice(0, 3).join(' ') || '기록 없음';
  byId('submitted').title = item.d;
  byId('topics').replaceChildren(...item.topics.map((tag) => {
    const span = document.createElement('span');
    span.textContent = tag;
    return span;
  }));
  byId('details').hidden = true;
  byId('retry').hidden = true;
  byId('loading').hidden = false;
  byId('loading').textContent = '풀이 불러오는 중';
  showReader();
  try {
    const bucket = await getBucket(item.id);
    if (selected === item) renderSolution(bucket[item.id]);
  } catch {
    if (selected !== item) return;
    byId('loading').textContent = '풀이를 불러오지 못했습니다.';
    byId('retry').hidden = false;
    byId('retry').onclick = () => openProblem(item);
  }
}

function renderList(id: string, entries: string[] = []) {
  const list = byId(id);
  list.replaceChildren(...entries.map((entry) => {
    const li = document.createElement('li');
    li.textContent = entry;
    return li;
  }));
  list.parentElement!.hidden = !entries.length;
}

function renderEvolution(evolution?: Solution['evolution']) {
  const section = byId('evolution-section');
  const summary = byId('evolution-summary');
  const list = byId('evolution-list');
  const revs = evolution?.revisions ?? [];
  if (!revs.length) {
    section.hidden = true;
    summary.textContent = '';
    list.replaceChildren();
    return;
  }
  summary.textContent = evolution?.summary ?? '';
  list.replaceChildren(
    ...revs.map((rev) => {
      const li = document.createElement('li');
      const head = document.createElement('div');
      head.className = 'rev-head';

      const label = document.createElement('strong');
      label.textContent = `${rev.rev}차 제출`;
      head.append(label);

      const metaParts: string[] = [];
      if (rev.verdict) metaParts.push(rev.verdict);
      const shortDate = rev.date.split(' ').slice(0, 3).join(' ');
      if (shortDate) metaParts.push(shortDate);
      if (rev.lang) metaParts.push(languages[rev.lang] ?? rev.lang);
      if (typeof rev.time_ms === 'number') metaParts.push(`${format(rev.time_ms)} ms`);
      if (typeof rev.memory_kb === 'number') metaParts.push(`${format(rev.memory_kb)} KB`);
      if (metaParts.length) {
        const meta = document.createElement('span');
        meta.textContent = metaParts.join(' · ');
        head.append(meta);
      }

      if (rev.sha) {
        const link = document.createElement('a');
        link.href = 'https://github.com/juwkim/boj/commit/' + encodeURIComponent(rev.sha);
        link.target = '_blank';
        link.rel = 'noopener';
        link.textContent = '커밋 ↗';
        head.append(link);
      }

      li.append(head);
      if (rev.note) {
        const note = document.createElement('p');
        note.className = 'rev-note';
        note.textContent = rev.note;
        li.append(note);
      }
      return li;
    }),
  );
  section.hidden = false;
}

function renderSolution(solution: Solution) {
  const { writeup, evolution, rel_path, code } = solution;
  const source = byId<HTMLAnchorElement>('source');
  source.href = 'https://github.com/juwkim/boj/tree/main/' + rel_path.split('/').map(encodeURIComponent).join('/');
  source.hidden = false;
  byId('pending').hidden = !!writeup;
  byId('explanation').hidden = !writeup;
  if (writeup) {
    byId('idea').textContent = writeup.one_line;
    byId('approach').textContent = writeup.approach;
    renderList('steps', writeup.walkthrough);
    byId('time-cost').textContent = writeup.complexity.time;
    byId('space-cost').textContent = writeup.complexity.space;
    byId('note').textContent = writeup.complexity.note ?? '';
    renderList('notes', writeup.code_notes);
    renderList('pitfalls', writeup.pitfalls);
  }
  renderEvolution(evolution);
  byId('summary').textContent = solution.problem_summary || '문제 원문에서 내용을 확인해 주세요.';
  const spec = byId<HTMLDetailsElement>('spec');
  spec.hidden = !solution.input_spec && !solution.output_spec;
  spec.open = false;
  byId('input').textContent = solution.input_spec;
  byId('output').textContent = solution.output_spec;
  byId('lines').textContent = format(solution.code_lines) + '줄';
  byId('code').textContent = code;
  byId('loading').hidden = true;
  byId('details').hidden = false;
  byId('code').parentElement!.scrollLeft = 0;
  window.clearTimeout(copyTimer);
  byId('copy').textContent = '코드 복사';
}

byId('copy').onclick = async () => {
  const item = selected;
  try {
    await navigator.clipboard.writeText(byId('code').textContent);
    if (selected !== item) return;
    byId('copy').textContent = '복사 완료';
  } catch {
    if (selected !== item) return;
    window.getSelection()?.selectAllChildren(byId('code'));
    byId('copy').textContent = '직접 복사해 주세요';
  }
  window.clearTimeout(copyTimer);
  copyTimer = window.setTimeout(() => {
    byId('copy').textContent = '코드 복사';
  }, 2400);
};

function bindControls() {
  filters.onsubmit = (event) => {
    event.preventDefault();
    filter();
  };
  query.oninput = () => {
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(filter, 120);
  };
  language.onchange = written.onchange = sort.onchange = filter;
  for (const button of tiers) {
    button.onclick = () => {
      tier = button.value;
      setPressed(tiers, tier);
      filter();
    };
  }
  expand.onclick = () => {
    const active = tags.classList.toggle('expanded');
    expand.setAttribute('aria-expanded', String(active));
    expand.textContent = active ? '접기' : '더보기';
  };
  filters.onreset = () => {
    tier = topic = '';
    sort.selectedIndex = 0;
    setPressed(tiers, tier);
    setPressed(tags.querySelectorAll('button'), topic);
    // 기본 reset 동작으로 입력값이 비워진 다음에 목록을 갱신한다.
    requestAnimationFrame(filter);
  };
  formPages.onsubmit = (event) => {
    event.preventDefault();
    changePage(Number(page.value));
  };
  page.onfocus = () => page.select();
  page.onblur = () => {
    page.value = String(currentPage);
  };
  byId('prev-page').onclick = () => changePage(currentPage - 1);
  byId('next-page').onclick = () => changePage(currentPage + 1);
  byId('previous').onclick = () => move(-1);
  byId('next').onclick = () => move(1);
  byId('close').onclick = () => closeReader();
  reader.oncancel = (event) => {
    event.preventDefault();
    closeReader();
  };
  wide.onchange = () => {
    if (!selected) return;
    reader.close();
    showReader();
  };
  document.addEventListener('keydown', (event) => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    if (event.target instanceof HTMLElement && event.target.matches('input,select,textarea')) return;
    if (event.key === 'Escape' && selected) {
      event.preventDefault();
      closeReader();
      return;
    }
    if (!selected && !(event.target instanceof Node && rows.contains(event.target))) return;
    const key = event.key.toLowerCase();
    const delta = key === 'j' || key === 'arrowdown' ? 1 : key === 'k' || key === 'arrowup' ? -1 : 0;
    if (!delta) return;
    event.preventDefault();
    if (selected) {
      move(delta);
    } else {
      const active = document.activeElement;
      const adjacent = delta > 0 ? active?.nextElementSibling : active?.previousElementSibling;
      if (adjacent instanceof HTMLAnchorElement) adjacent.focus();
    }
  });
}

async function start() {
  let manifest: Manifest;
  try {
    manifest = await fetchJson<Manifest>('/boj-data/manifest.json');
  } catch {
    byId('count').textContent = '목록을 불러오지 못했습니다.';
    byId('empty').hidden = false;
    byId('message').textContent = '연결 상태를 확인한 뒤 다시 시도해 주세요.';
    byId('recover').textContent = '다시 시도';
    byId('recover').onclick = start;
    return;
  }
  const { total, writeups_done } = manifest;
  byId('total').textContent = format(total);
  byId('done').textContent = format(writeups_done) + ' / ' + format(total);
  const progress = byId<HTMLProgressElement>('progress');
  progress.max = total;
  progress.value = writeups_done;
  for (const button of tiers) {
    const name = button.value;
    const count = name ? manifest.tier_total[name] : total;
    const done = name ? manifest.tier_done[name] ?? 0 : writeups_done;
    button.querySelector('span')!.textContent = format(count);
    button.title = `해설 작성 완료 ${format(done)} / ${format(count)}`;
  }
  renderTags(manifest.top_tags);
  all = indexProblems(manifest.items);
  bindControls();
  filter();
  const id = new URL(location.href).searchParams.get('p');
  if (id !== null) {
    const item = results.find((item) => item.id === Number(id));
    if (item) openProblem(item);
    else updateUrl();
  }
}

start();
