(() => {
  'use strict';

  const section = document.getElementById('sessions');
  const list = document.getElementById('session-items');
  const sessions = Array.from(list.children);
  const search = document.getElementById('session-search');
  const agent = document.getElementById('session-agent');
  const sort = document.getElementById('session-sort');
  const count = document.getElementById('session-count');
  const empty = document.getElementById('session-empty');
  const clear = document.getElementById('clear-filters');
  const more = document.getElementById('more-sessions');
  const step = Number(section.dataset.pageSize);
  let limit = step;

  function updateList() {
    const query = search.value.trim().toLowerCase();
    const matches = sessions.filter((row) => row.dataset.search.includes(query) &&
      (!agent.value || row.dataset.agent === agent.value));
    matches.sort((a, b) => Number(b.dataset[sort.value]) - Number(a.dataset[sort.value]));
    for (const row of sessions) row.hidden = true;

    const visible = matches.slice(0, limit);
    for (const row of visible) {
      row.hidden = false;
      list.append(row);
    }

    count.textContent = `Showing ${visible.length} of ${matches.length} ${matches.length === 1 ? 'session' : 'sessions'}`;
    empty.hidden = matches.length > 0;
    empty.textContent = 'No matching sessions. Try a different search or reset the filters.';
    clear.hidden = !query && !agent.value && sort.value === 'cost';
    more.parentElement.hidden = matches.length <= limit;
    return visible;
  }

  function resetFilters() {
    search.value = '';
    agent.value = '';
    sort.value = 'cost';
    limit = step;
  }

  function openLinkedSession() {
    if (!/^#session-\d+$/.test(location.hash)) return;
    const linked = document.getElementById(location.hash.slice(1));
    const position = sessions.indexOf(linked);
    if (position === -1) return;
    resetFilters();
    limit = Math.max(step, position + 1);
    updateList();
    linked.open = true;
    linked.scrollIntoView({ block: 'nearest' });
    linked.querySelector('summary').focus({ preventScroll: true });
  }

  function refreshFilters() {
    limit = step;
    updateList();
  }

  search.addEventListener('input', refreshFilters);
  agent.addEventListener('change', refreshFilters);
  sort.addEventListener('change', refreshFilters);
  clear.addEventListener('click', () => {
    resetFilters();
    updateList();
    search.focus();
  });
  more.addEventListener('click', () => {
    const firstNewIndex = limit;
    limit += step;
    updateList()[firstNewIndex]?.querySelector('summary').focus();
  });
  window.addEventListener('hashchange', openLinkedSession);
  document.querySelector('.spotlight-link')?.addEventListener('click', (event) => {
    if (event.currentTarget.hash === location.hash) {
      event.preventDefault();
      openLinkedSession();
    }
  });

  section.querySelector('.filter-bar').hidden = false;
  updateList();
  openLinkedSession();
})();
