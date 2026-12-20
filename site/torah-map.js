const books = ['Genesis', 'Exodus', 'Leviticus', 'Numbers', 'Deuteronomy'];
const pageSize = 10;
const buckets = new Map();

async function groupFor(value) {
  const bucket = value % 32;
  if (!buckets.has(bucket)) {
    const url = new URL(`./data/torah-map/${bucket}.json`, import.meta.url);
    const request = fetch(url).then(response => {
      if (!response.ok) throw Error('Torah map unavailable');
      return response.json();
    }).catch(error => {
      buckets.delete(bucket);
      throw error;
    });
    buckets.set(bucket, request);
  }
  return (await buckets.get(bucket))[value];
}

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function action(label, callback, className) {
  const button = element('button', label, className);
  button.type = 'button';
  button.addEventListener('click', callback);
  return button;
}

const scoreLabel = score => (score / 1000).toFixed(3);
const intensity = score => score >= 1000 ? 4 : score >= 500 ? 3 : score >= 250 ? 2 : 1;

export function createTorahMap(panel, portions, openVerse) {
  const body = panel.querySelector('.map-body');
  const byId = new Map(portions.map(p => [p.id, p]));
  let selection = {}, group, request = 0, filter = null, linkedOnly = false, limit = pageSize;

  function render() {
    const {value, source} = selection;
    const sourceRow = source && group.verses.find(([id, ch, v]) =>
      id === source.portion && ch === source.chapter && v === source.verse);
    const rows = linkedOnly ? group.verses.filter(row =>
      sourceRow?.[4] && row[4] && (row !== sourceRow || row[5] > 1)) : group.verses;
    const total = group.verses.reduce((sum, row) => sum + row[5], 0);
    const heading = element('p', `Value ${value} · ${group.df.toLocaleString()} ${group.df === 1 ? 'verse' : 'verses'}`, 'map-title');
    const info = element('p', `${total.toLocaleString()} word ${total === 1 ? 'occurrence' : 'occurrences'} · Torah IDF ${scoreLabel(group.idf)}`, 'muted');
    body.replaceChildren(heading, info, element('p', 'A higher TF-IDF means the value is more concentrated in that verse relative to the Torah.', 'map-note'));
    if (sourceRow) {
      const label = element('label', undefined, 'check');
      const check = element('input');
      check.type = 'checkbox';
      check.checked = linkedOnly;
      check.addEventListener('change', () => {
        linkedOnly = check.checked;
        filter = null;
        limit = pageSize;
        render();
        body.querySelector('input').focus();
      });
      label.append(check, 'Only published links to the selected word');
      body.append(label);
    }
    if (!rows.length) {
      body.append(element('p', 'This word has no published links. Clear the filter to see every verse containing its value.', 'map-note'));
      return;
    }
    const stats = new Map();
    for (const [id, , , score] of rows) {
      const stat = stats.get(id) || {count: 0, peak: 0};
      stat.count++;
      stat.peak = Math.max(stat.peak, score);
      stats.set(id, stat);
    }
    body.append(element('p', 'Each tile is one portion. Darker tiles have a higher peak verse TF-IDF. Choose a tile to filter the list.', 'map-note'));
    for (const book of books) {
      const line = element('div', undefined, 'map-book');
      line.append(element('span', book));
      const tiles = element('div', undefined, 'map-tiles');
      for (const p of portions.filter(p => p.range[0][0] === book)) {
        const stat = stats.get(p.id);
        const tile = action(p.id, () => {
          filter = filter === p.id ? null : p.id;
          limit = pageSize;
          render();
          body.querySelector(`[data-portion="${p.id}"]`).focus();
        }, 'map-tile');
        tile.dataset.portion = p.id;
        tile.dataset.level = stat ? intensity(stat.peak) : 0;
        tile.disabled = !stat;
        tile.title = `${p.name} · ${stat?.count || 0} matching verses` + (stat ? ` · peak TF-IDF ${scoreLabel(stat.peak)}` : '');
        tile.setAttribute('aria-label', tile.title);
        tile.setAttribute('aria-pressed', String(filter === p.id));
        tiles.append(tile);
      }
      line.append(tiles);
      body.append(line);
    }
    const visible = filter === null ? rows : rows.filter(row => row[0] === filter);
    const title = element('div', undefined, 'map-list-title');
    title.append(element('strong', filter === null ? 'All portions' : byId.get(filter).name));
    if (filter !== null) title.append(action('Show all portions', () => {
      const previous = filter;
      filter = null;
      limit = pageSize;
      render();
      body.querySelector(`[data-portion="${previous}"]`).focus();
    }, 'quiet'));
    body.append(title, element('p', `${visible.length} ${visible.length === 1 ? 'verse' : 'verses'} ranked by TF-IDF`, 'muted'));
    for (const row of visible.slice(0, limit)) {
      const [id, chapter, verse, score, , count] = row;
      const p = byId.get(id);
      const ref = `${p.range[0][0]} ${chapter}:${verse}`;
      const button = action(undefined, () => openVerse({id, chapter, verse, value}), 'map-result');
      const detail = element('span', undefined, 'map-result-ref');
      detail.append(element('strong', ref), element('small', p.name + (count > 1 ? ` · ${count} words` : '') + (row === sourceRow ? ' · selected verse' : '')));
      button.append(detail, element('span', scoreLabel(score), 'map-score'), element('span', '→'));
      button.setAttribute('aria-label', `Open ${ref}, ${p.name}, TF-IDF ${scoreLabel(score)}`);
      body.append(button);
    }
    if (visible.length > limit) body.append(action('Show more verses', () => {
      const firstNew = limit;
      limit += pageSize;
      render();
      body.querySelectorAll('.map-result')[firstNew].focus();
    }, 'map-more'));
  }

  async function refresh() {
    const generation = ++request;
    if (!panel.open) return;
    const {supported, value} = selection;
    if (!supported || !Number.isSafeInteger(value) || value <= 0) {
      body.textContent = !supported ? 'Torah scores are available for Standard · Hechrechi, Whole word, As written · ketiv.'
        : value === 0 ? 'The Torah index covers positive gematria values. Zero has no score.'
        : 'Select a word or enter a value to see where it occurs across the Torah.';
      return;
    }
    body.textContent = 'Loading Torah matches…';
    try {
      const result = await groupFor(value);
      if (request !== generation) return;
      group = result;
      if (group) render();
      else body.textContent = `No Torah verses contain a whole written word with value ${value}.`;
    } catch {
      if (request !== generation) return;
      body.replaceChildren(element('p', 'The Torah matches could not be loaded.'), action('Try again', refresh));
    }
  }

  panel.addEventListener('toggle', refresh);
  return function update(next) {
    selection = next;
    filter = null;
    linkedOnly = false;
    limit = pageSize;
    refresh();
  };
}
