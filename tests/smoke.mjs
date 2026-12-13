import assert from 'node:assert/strict';
import { test } from 'node:test';
const url = process.env.APP_URL ?? 'http://localhost:8091';
async function call(path, status = 200, body) {
  const r = await fetch(url + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const value = status === 204 ? null : await r.text();
  assert.equal(r.status, status, value ?? '');
  return value;
}

test('chamado N1 percorre N2 e N3 e é concluído com histórico', async () => {
  assert.match(await call('/'), /Fila de chamados/);
  const response = await fetch(url + '/api/tickets', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Rede para testes', description: 'Caso criado pelo teste de integração', level: 1, priority: 'high'
    })
  });
  assert.equal(response.status, 201);
  const ticket = await response.json();
  assert.equal(response.headers.get('location'), '/api/tickets/' + ticket.id);
  const path = '/api/tickets/' + ticket.id;
  const action = (action, version, note, status = 204) =>
    call(path + '/transitions', status, { action, version, note });
  await action('xyz', 1, null, 400);
  await action('complete', 1, 'Prematura', 409);
  const starts = await Promise.all(Array.from({ length: 10 }, () =>
    fetch(url + path + '/transitions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'start', version: 1 })
    })));
  assert.equal(starts.filter((response) => response.status === 204).length, 1);
  assert.equal(starts.filter((response) => response.status === 409).length, 9);
  await action('escalate', 2, 'Encaminhar ao suporte');
  await action('start', 2, null, 409);
  await action('start', 3);
  await action('escalate', 4, 'Encaminhar ao especialista');
  await action('start', 5);
  await action('escalate', 6, 'Acima do N3', 409);
  await action('complete', 6, '', 400);
  await action('complete', 6, 'Conexão restaurada');
  const result = JSON.parse(await call(path));
  assert.equal(result.ticket.level, 3);
  assert.equal(result.ticket.status, 'done');
  assert.deepEqual(result.history.map((e) => e.action),
    ['create', 'start', 'escalate', 'start', 'escalate', 'start', 'complete']);
  const list = JSON.parse(await call('/api/tickets?level=3&status=done'));
  assert.ok(list.items.some((entry) => entry.id === ticket.id));
});

test('fila respeita o filtro e pagina sem repetir chamados', async () => {
  for (let i = 0; i < 21; i++) {
    await call('/api/tickets', 201, {
      title: 'Paginação ' + i, description: 'Registro sintético de fila', level: 2, priority: 'normal'
    });
  }
  const filter = '/api/tickets?level=2&status=open';
  const first = JSON.parse(await call(filter));
  assert.equal(first.items.length, 20);
  assert.equal(typeof first.next, 'number');
  const second = JSON.parse(await call(filter + '&before=' + first.next));
  assert.ok(second.items.length >= 1);
  const items = [...first.items, ...second.items];
  assert.ok(items.every((ticket) => ticket.level === 2 && ticket.status === 'open'));
  assert.equal(new Set(items.map((ticket) => ticket.id)).size, items.length);
  assert.ok(second.items[0].id < first.items.at(-1).id);
});

test('busca por número e assunto combina com filtros e metadados de tempo', async () => {
  const ticket = JSON.parse(await call('/api/tickets', 201, {
    title: 'Falha na conexão óptica', description: 'Registro sintético', level: 2, priority: 'high'
  }));
  const byTitle = JSON.parse(await call('/api/tickets?level=2&status=open&q=CONEXAO+OPTICA'));
  assert.ok(byTitle.items.some((item) => item.id === ticket.id));
  const byId = JSON.parse(await call('/api/tickets?q=%23' + ticket.id));
  assert.deepEqual(byId.items.map((item) => item.id), [ticket.id]);
  assert.equal(byId.items[0].statusSince, byId.items[0].createdAt);
  assert.equal(byId.totals.open, 1);
  await call('/api/tickets/' + ticket.id + '/transitions', 204, { action: 'start', version: 1 });
  const updated = JSON.parse(await call('/api/tickets?q=%23' + ticket.id));
  assert.equal(updated.items[0].status, 'active');
  assert.ok(Date.parse(updated.items[0].statusSince) >= Date.parse(ticket.createdAt));
  const wrongLevel = JSON.parse(await call('/api/tickets?level=1&q=%23' + ticket.id));
  assert.equal(wrongLevel.items.length, 0);
  await call('/api/tickets/' + ticket.id + '/transitions', 204, {
    action: 'complete', version: updated.items[0].version, note: 'Conexão restaurada no N2'
  });
  const completed = JSON.parse(await call('/api/tickets/' + ticket.id));
  assert.equal(completed.ticket.level, 2);
  assert.equal(completed.ticket.status, 'done');
});
