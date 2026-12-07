const $ = (selector) => document.querySelector(selector);
const labels = { open: 'Aberto', active: 'Em atendimento', done: 'Concluído' };
const priorities = { low: 'Baixa', normal: 'Normal', high: 'Alta' };
const events = { create: 'Chamado aberto', start: 'Atendimento iniciado', escalate: 'Chamado escalonado', complete: 'Chamado concluído' };
const levelNames = ['Triagem', 'Suporte', 'Especialista'];
const dateFormat = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const relative = new Intl.RelativeTimeFormat('pt-BR');
const filter = $('#filter');
const list = $('#queue-list');
const more = $('#more');
const panel = $('#ticket-panel');
const transition = $('#transition');
const note = transition.elements.note;
const submitAction = $('#apply-action');
const counters = [...document.querySelectorAll('.metrics button')];
const createDialog = $('#create-dialog');
let cursor = null;
let appliedFilters = new URLSearchParams();
let listRequest;
let detailRequest;
let selected;
let selectedId;
let updating = false;

function node(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

async function api(path, { body, signal } = {}) {
  let response;
  try {
    response = await fetch('/api/' + path, body === undefined ? { signal } : {
      signal, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Não foi possível conectar ao servidor. Verifique a conexão e tente novamente.');
  }
  if (response.status === 204) return;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Não foi possível concluir a operação.');
    error.status = response.status;
    throw error;
  }
  return data;
}

function dateLabel(value) {
  const parts = Object.fromEntries(dateFormat.formatToParts(new Date(value)).map(({ type, value }) => [type, value]));
  return parts.day + '/' + parts.month + ' ' + parts.hour + ':' + parts.minute;
}

function waitLabel(value) {
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 60_000));
  if (minutes === 0) return 'Menos de 1 min na fila';
  if (minutes < 60) return relative.format(-minutes, 'minute') + ' na fila';
  if (minutes < 1440) return relative.format(-Math.floor(minutes / 60), 'hour') + ' na fila';
  return relative.format(-Math.floor(minutes / 1440), 'day') + ' na fila';
}

function priority(value) {
  const element = node('span', undefined, 'priority' + (value === 'high' ? ' high' : ''));
  if (value === 'high') {
    const mark = node('span', undefined, 'priority-icon');
    mark.setAttribute('aria-hidden', 'true');
    element.append(mark);
  }
  element.append(priorities[value]);
  return element;
}

function statusLabel(value) {
  return node('span', labels[value], 'status ' + value);
}

function row(ticket) {
  const tr = node('tr');
  tr.dataset.id = ticket.id;
  const subject = node('td');
  const opener = node('button', ticket.title, 'subject');
  opener.type = 'button';
  opener.setAttribute('aria-controls', panel.id);
  opener.addEventListener('click', () => showTicket(ticket.id, true));
  const mobile = node('span', undefined, 'mobile-meta');
  mobile.append('N' + ticket.level, ' · ', priority(ticket.priority), ' · ', statusLabel(ticket.status));
  subject.append(node('span', '#' + ticket.id + ' ', 'mobile-number'), opener, mobile);
  const number = node('td', '#' + ticket.id, 'ticket-number');
  const level = node('td', 'N' + ticket.level, 'desktop-meta');
  const priorityCell = node('td', undefined, 'desktop-meta');
  const statusCell = node('td', undefined, 'desktop-meta');
  priorityCell.append(priority(ticket.priority));
  statusCell.append(statusLabel(ticket.status));
  const dates = node('td', undefined, 'ticket-dates');
  const date = node('time', dateLabel(ticket.createdAt));
  date.dateTime = ticket.createdAt;
  dates.append(date);
  if (ticket.status === 'open') dates.append(node('small', waitLabel(ticket.statusSince)));
  tr.append(number, subject, level, priorityCell, statusCell, dates);
  const active = ticket.id === selectedId;
  tr.classList.toggle('selected', active);
  opener.setAttribute('aria-expanded', String(active));
  return tr;
}

function useFilters() {
  appliedFilters = new URLSearchParams(new FormData(filter));
  for (const [key, value] of [...appliedFilters]) {
    if (!value.trim()) appliedFilters.delete(key);
  }
  for (const counter of counters)
    counter.setAttribute('aria-pressed', String(counter.dataset.status === $('#status').value));
  return refresh();
}

async function refresh(append = false) {
  if (append && (cursor === null || more.disabled)) return;
  const params = new URLSearchParams(appliedFilters);
  if (append) {
    params.set('before', cursor);
  } else {
    cursor = null;
    list.replaceChildren();
    more.hidden = true;
    $('#empty').hidden = true;
    for (const status of Object.keys(labels)) $('#' + status + '-count').textContent = '—';
  }
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  more.disabled = true;
  $('#queue-message').textContent = 'Carregando chamados…';
  try {
    const data = await api('tickets?' + params, { signal: request.signal });
    if (request !== listRequest) return;
    list.append(...data.items.map(row));
    for (const [status, count] of Object.entries(data.totals)) $('#' + status + '-count').textContent = count;
    cursor = data.next;
    $('#empty').hidden = list.childElementCount !== 0;
    more.hidden = cursor === null;
    $('#queue-message').textContent = '';
  } catch (error) {
    if (request === listRequest && error.name !== 'AbortError') $('#queue-message').textContent = error.message;
  } finally {
    if (request === listRequest) more.disabled = false;
  }
}

function markSelected() {
  for (const tr of list.rows) {
    const active = Number(tr.dataset.id) === selectedId;
    tr.classList.toggle('selected', active);
    tr.querySelector('.subject').setAttribute('aria-expanded', String(active));
  }
}

function clearNoteError() {
  note.removeAttribute('aria-invalid');
  $('#ticket-error').textContent = '';
}

function actionForm() {
  const waiting = selected.status === 'open';
  const escalating = !waiting && selected.level < 3 && transition.elements.mode.value === 'escalate';
  const action = waiting ? 'start' : escalating ? 'escalate' : 'complete';
  $('#action-choice').hidden = waiting || selected.level === 3;
  $('#note-label').hidden = waiting;
  $('#note-title').textContent = escalating ? 'Justificativa do escalonamento' : 'Descrição da solução';
  submitAction.value = action;
  submitAction.textContent = waiting ? 'Iniciar atendimento'
    : escalating ? 'Escalonar para N' + (selected.level + 1) : 'Concluir chamado';
  submitAction.disabled = updating;
  submitAction.hidden = false;
  transition.hidden = selected.status === 'done';
}

function renderDetails({ ticket, history }) {
  selected = ticket;
  $('#ticket-title').textContent = '#' + ticket.id + ' · ' + ticket.title;
  $('#ticket-state').replaceChildren(statusLabel(ticket.status), priority(ticket.priority));
  $('#ticket-description').textContent = ticket.description;
  const visited = new Set(history.map((entry) => entry.level));
  $('#ticket-levels').replaceChildren(...levelNames.map((name, index) => {
    const level = index + 1;
    const step = node('li');
    const state = level === ticket.level ? 'Nível atual' : visited.has(level) ? 'Percorrido' : '';
    if (level === ticket.level) step.setAttribute('aria-current', 'step');
    step.append(node('strong', 'N' + level), node('span', name));
    if (state) step.append(node('small', state));
    return step;
  }));
  $('#history').replaceChildren(...history.map((entry) => {
    const item = node('li');
    const date = node('time', dateLabel(entry.at));
    date.dateTime = entry.at;
    item.append(node('strong', events[entry.action] + ' · N' + entry.level), date);
    if (entry.note) item.append(node('p', entry.note));
    return item;
  }));
  transition.reset();
  clearNoteError();
  actionForm();
  $('#ticket-content').hidden = false;
}

async function showTicket(id, focus = false) {
  selectedId = id;
  selected = null;
  panel.hidden = false;
  $('#workspace').classList.add('has-detail');
  markSelected();
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  $('#ticket-title').textContent = 'Chamado #' + id;
  $('#detail-message').textContent = 'Carregando ficha…';
  $('#ticket-content').hidden = true;
  if (focus) $('#ticket-title').focus();
  try {
    const result = await api('tickets/' + id, { signal: request.signal });
    if (request !== detailRequest) return;
    renderDetails(result);
    $('#detail-message').textContent = '';
  } catch (error) {
    if (request === detailRequest && error.name !== 'AbortError') $('#detail-message').textContent = error.message;
  }
}

$('#close-ticket').addEventListener('click', () => {
  const opener = list.querySelector('tr[data-id="' + selectedId + '"] .subject');
  detailRequest?.abort();
  detailRequest = null;
  selected = null;
  selectedId = null;
  panel.hidden = true;
  $('#workspace').classList.remove('has-detail');
  markSelected();
  (opener ?? $('#queue')).focus();
});

filter.addEventListener('submit', (event) => { event.preventDefault(); useFilters(); });
$('#level').addEventListener('change', useFilters);
$('#status').addEventListener('change', useFilters);
for (const counter of counters) counter.addEventListener('click', () => {
  $('#status').value = $('#status').value === counter.dataset.status ? '' : counter.dataset.status;
  useFilters();
});
more.addEventListener('click', () => refresh(true));

$('#open-create').addEventListener('click', () => {
  $('#create-error').textContent = '';
  createDialog.showModal();
});
$('#create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  body.level = Number(body.level);
  event.submitter.disabled = true;
  $('#create-error').textContent = '';
  try {
    const ticket = await api('tickets', { body });
    event.target.reset();
    createDialog.close();
    $('#notice').textContent = 'Chamado #' + ticket.id + ' aberto.';
    await refresh();
  } catch (error) { $('#create-error').textContent = error.message; }
  finally { event.submitter.disabled = false; }
});

$('#action-choice').addEventListener('change', () => {
  note.value = '';
  clearNoteError();
  actionForm();
});
note.addEventListener('input', () => {
  if (note.hasAttribute('aria-invalid') && note.value.trim()) clearNoteError();
});
transition.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!selected || updating) return;
  const action = submitAction.value;
  if (action !== 'start' && !note.value.trim()) {
    $('#ticket-error').textContent = action === 'complete' ? 'Descreva a solução.' : 'Justifique o escalonamento.';
    note.setAttribute('aria-invalid', 'true');
    note.focus();
    return;
  }
  const { id, version } = selected;
  const draft = note.value;
  updating = true;
  submitAction.disabled = true;
  clearNoteError();
  try {
    await api('tickets/' + id + '/transitions', { body: { action, version, note: draft } });
    const updates = [refresh()];
    if (selectedId === id) updates.push(showTicket(id));
    await Promise.all(updates);
  } catch (error) {
    if (selectedId !== id) return;
    if (error.status === 409) {
      await showTicket(id);
      if (selectedId !== id || !selected) return;
      if (action === 'escalate' && selected.status === 'active' && selected.level < 3) {
        transition.elements.mode.value = 'escalate';
        actionForm();
      }
      if (submitAction.value === action) note.value = draft;
    }
    $('#ticket-error').textContent = error.message;
  } finally {
    updating = false;
    if (selected) submitAction.disabled = false;
  }
});
useFilters();
