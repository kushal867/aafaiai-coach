(() => {
  'use strict';

  const tabList = document.querySelector('.findings-tabs');
  const tabs = Array.from(tabList.children);
  const panels = tabs.map((tab) => document.getElementById(tab.getAttribute('aria-controls')));

  function selectFinding(index, focus = false) {
    for (const [position, tab] of tabs.entries()) {
      const selected = position === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panels[position].hidden = !selected;
    }
    if (focus) tabs[index].focus();
  }

  for (const [index, tab] of tabs.entries()) {
    const panel = panels[index];
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.tabIndex = 0;
    tab.addEventListener('click', () => selectFinding(index));
    tab.addEventListener('keydown', (event) => {
      let next = index;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      selectFinding(next, true);
    });
  }
  selectFinding(Math.max(0, panels.findIndex((panel) => Number(panel.dataset.findingsCount) > 0)));
  tabList.hidden = false;

  const section = document.getElementById('sessions');
  const list = document.getElementById('session-items');
  const sessions = Array.from(list.children);
  const search = document.getElementById('session-search');
  const agent = document.getElementById('session-agent');
  const sort = document.getElementById('session-sort');
  const count = document.getElementById('session-count');
  const empty = document.getElementById('session-empty');
  const clear = document.getElementById('clear-filters');
  const projectChip = document.getElementById('clear-project');
  const more = document.getElementById('more-sessions');
  const step = Number(section.dataset.pageSize);
  let limit = step;
  let selectedProject = '';

  function updateList() {
    const query = search.value.trim().toLowerCase();
    const matches = sessions.filter((row) => row.dataset.search.includes(query) &&
      (!agent.value || row.dataset.agent === agent.value) &&
      (!selectedProject || row.dataset.project === selectedProject));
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
    clear.hidden = !query && !agent.value && !selectedProject && sort.value === 'cost';
    projectChip.hidden = !selectedProject;
    more.parentElement.hidden = matches.length <= limit;
    return visible;
  }

  function resetFilters() {
    search.value = '';
    agent.value = '';
    sort.value = 'cost';
    selectedProject = '';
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
  projectChip.addEventListener('click', () => {
    selectedProject = '';
    refreshFilters();
    search.focus();
  });
  for (const link of document.querySelectorAll('[data-filter-project]')) {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      resetFilters();
      selectedProject = link.dataset.filterProject;
      const name = link.querySelector('span').textContent;
      projectChip.textContent = `${name} ×`;
      projectChip.setAttribute('aria-label', `Remove project filter for ${name}`);
      refreshFilters();
      section.scrollIntoView({ block: 'start' });
      search.focus({ preventScroll: true });
    });
  }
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
