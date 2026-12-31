'use strict';
const AID = { food: 'طرد غذائي', water: 'مياه', hygiene: 'مواد نظافة', shelter: 'مستلزمات إيواء', cash: 'مساعدة نقدية' };
const ACTIONS = {
  create_family: 'إضافة عائلة', update_family: 'تعديل عائلة', delete_family: 'حذف عائلة',
  create_distribution: 'تسجيل تسليم', update_distribution: 'تعديل تسليم', delete_distribution: 'حذف تسليم',
  create_backup: 'عمل نسخة احتياطية', restore_backup: 'استرجاع نسخة',
};
const ERRORS = {
  bad_login: 'اسم المستخدم أو كلمة السر غلط.', locked: 'محاولات كثيرة غلط. جربوا بعد 15 دقيقة.',
  not_signed_in: 'لازم تسجيل دخول من جديد.', forbidden: 'هذه العملية للمدير بس.',
  family_exists: 'هذا الرمز مسجل لعائلة ثانية.', not_found: 'السجل مش موجود.',
  has_distributions: 'ما بنقدر نحذف عائلة إلها تسليمات مسجلة.', invalid_input: 'في معلومة ناقصة أو غلط.',
  offline: 'ما في إنترنت.', server_error: 'صار خطأ بالخادم. جربوا مرة ثانية.',
};
const BACKUP_KINDS = { daily: 'تلقائية', manual: 'يدوية', before_restore: 'قبل الاسترجاع' };
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const saved = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, val) => localStorage.setItem(k, JSON.stringify(val)),
};
let user = null;
let families = [];

// ---- helpers ----
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body),
    });
  } catch { throw Object.assign(new Error('offline'), { code: 'offline' }); }
  const data = await res.json().catch(() => ({ error: 'server_error' }));
  if (!res.ok) {
    if (data.error === 'not_signed_in' && user) signedOut();
    throw Object.assign(new Error(data.message), { code: data.error, data });
  }
  return data;
}
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const say = (form, message, bad = false) => {
  const m = $('.msg', form); m.textContent = message; m.classList.toggle('bad', bad);
  if (message) m.scrollIntoView({ block: 'center' });
};
const errorText = (err) => ERRORS[err.code] || ERRORS.server_error;
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
// Keeps English words and numbers from changing places inside an Arabic line.
const iso = (value) => `\u2068${value}\u2069`;
const when = (time) => iso(new Date(time).toLocaleString('ar-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' }));
const familyName = (id) => { const f = families.find((x) => x.id === id); return f ? `${iso(f.label)} (${iso(id)})` : iso(id); };
const fill = (list, rows, empty) => list.replaceChildren(...(rows.length ? rows : [el('li', { textContent: empty })]));
const button = (text, onclick, cls = 'second') => el('button', { type: 'button', textContent: text, className: cls, onclick });

// Runs a form's work once at a time and shows any error under it.
function onSubmit(form, work) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('button', form);
    btn.disabled = true; say(form, 'لحظة...');
    try { await work(Object.fromEntries(new FormData(form))); } catch (err) { say(form, errorText(err), true); }
    btn.disabled = false;
  });
}

// ---- sign in ----
onSubmit($('#login-form'), async (f) => {
  user = await api('POST', 'login', f);
  saved.set('user', user);
  $('#login-form').reset(); say($('#login-form'), '');
  await start();
});
$('#logout').onclick = async () => {
  try { await api('POST', 'logout'); } catch { say($('#give-form'), 'الخروج بيحتاج إنترنت.', true); return; }
  signedOut();
};
function signedOut() {
  user = null; families = [];
  localStorage.removeItem('user'); localStorage.removeItem('families');
  show();
}

async function start() {
  $('#who-name').textContent = user.username;
  await loadFamilies();
  show();
  sync();
}
async function loadFamilies() {
  try {
    families = (await api('GET', 'families')).families;
    saved.set('families', families);
  } catch (err) {
    if (err.code !== 'offline') throw err;
    families = saved.get('families', []);
  }
  $('#family-options').replaceChildren(...families.map((f) => el('option', { value: f.id, textContent: `${f.label} - ${f.area}` })));
}

// ---- pages ----
const pages = {
  give: showQueue,
  async missing() {
    const f = Object.fromEntries(new FormData($('#missing-form')));
    if (!f.cycle) return;
    const r = await api('GET', `summary?${new URLSearchParams(f)}`);
    $('#missing-count').textContent = `استلمت ${r.served} من ${r.families} عائلة. باقي ${r.missing.length}.`;
    fill($('#missing'), r.missing.map((x) => el('li', {}, el('strong', { textContent: `${iso(x.label)} (${iso(x.id)})` }),
      el('span', { textContent: `${iso(x.area)}، ${x.members} أفراد` }))), 'كل العائلات استلمت.');
  },
  async families() { await loadFamilies(); drawFamilies(); },
  async records() {
    const f = Object.fromEntries([...new FormData($('#records-form'))].filter(([, val]) => val));
    const r = await api('GET', `distributions?${new URLSearchParams(f)}`);
    $('#records-count').textContent = `${r.count} تسليم`;
    fill($('#records'), r.distributions.map(recordRow), 'ما في تسليمات.');
  },
  async audit() {
    const [r, u, b] = await Promise.all([api('GET', 'audit'), api('GET', 'usage'), api('GET', 'backups')]);
    $('#usage').textContent = `${u.today} طلب من ${u.dailyLimit} (${u.percent}%)${u.alert ? '. تنبيه: قربنا من الحد اليومي.' : ''}`;
    $('#usage').classList.toggle('alert', u.alert);
    $('#usage-bar').value = u.percent;
    fill($('#backups'), b.backups.map(backupRow), 'ما في نسخ بعد.');
    fill($('#audit'), r.entries.map((a) => el('li', {}, el('strong', { textContent: `${ACTIONS[a.action]}: ${iso(a.target)}` }),
      el('span', { textContent: `${iso(a.user)}، ${when(a.at)}` }))), 'ما في تغييرات بعد.');
  },
};
async function show() {
  const page = !user ? 'login' : pages[location.hash.slice(1)] ? location.hash.slice(1) : 'give';
  $$('main > section').forEach((s) => { s.hidden = s.id !== `view-${page}`; });
  $('#tabs').hidden = $('#who').hidden = !user;
  $$('.admin').forEach((n) => { n.hidden = user?.role !== 'admin'; });
  $$('#tabs a').forEach((a) => (a.hash === `#${page}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (!user) return;
  try { await pages[page](); } catch (err) {
    if (user) $(`#view-${page} .list`)?.replaceChildren(el('li', { className: 'bad', textContent: errorText(err) }));
  }
}
addEventListener('hashchange', show);

function drawFamilies() {
  const q = $('#family-search').value.trim().toLowerCase();
  const rows = families.filter((f) => `${f.id} ${f.label} ${f.area}`.toLowerCase().includes(q)).map((f) => {
    const li = el('li', {}, el('strong', { textContent: `${iso(f.label)} (${iso(f.id)})` }), el('span', { textContent: `${iso(f.area)}، ${f.members} أفراد` }));
    if (user.role === 'admin') li.append(el('div', { className: 'actions' }, button('تعديل', () => openFamily(f)), button('حذف', () => remove('families', f.id), 'second danger')));
    return li;
  });
  fill($('#families'), rows, 'ما في عائلات بهذا البحث.');
}
$('#family-search').oninput = drawFamilies;

function recordRow(d) {
  const li = el('li', {}, el('strong', { textContent: familyName(d.familyId) }),
    el('span', { textContent: `${AID[d.aidType]}، شهر ${iso(d.cycle)}، الكمية ${d.quantity}. سجّله ${iso(d.givenBy)}، ${when(d.givenAt)}${d.notes ? `. ${d.notes}` : ''}` }));
  if (user.role === 'admin') li.append(el('div', { className: 'actions' }, button('تعديل', () => openRecord(d)), button('حذف', () => remove('distributions', d.id), 'second danger')));
  return li;
}
function backupRow(b) {
  return el('li', {}, el('strong', { textContent: `نسخة ${BACKUP_KINDS[b.kind]}، ${when(b.at)}` }), el('span', { textContent: `${b.records} سجل` }),
    el('div', { className: 'actions' }, button('تنزيل', () => download(b.id)), button('استرجاع', () => restore(b), 'second danger')));
}
async function backupWork(work) {
  const m = $('#backup-msg'); m.textContent = 'لحظة...';
  try { m.textContent = await work(); } catch (err) { m.textContent = errorText(err); }
}
$('#new-backup').onclick = () => backupWork(async () => { await api('POST', 'backups'); await show(); return 'تم عمل النسخة.'; });
const download = (id) => backupWork(async () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(await api('GET', `backups/${id}`), null, 1)], { type: 'application/json' }));
  el('a', { href: url, download: `aid-backup-${id}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'تم التنزيل.';
});
function restore(b) {
  if (!confirm(`استرجاع نسخة ${when(b.at)}؟ رح ترجع كل العائلات والتسليمات لهذا الوقت. بنحفظ نسخة من الوضع الحالي قبلها.`)) return;
  backupWork(async () => { const r = await api('POST', `restore/${b.id}`); await show(); return `تم استرجاع ${r.records} سجل.`; });
}
async function remove(kind, id) {
  if (!confirm(`حذف ${id}؟`)) return;
  try { await api('DELETE', `${kind}/${id}`); show(); } catch (err) { alert(errorText(err)); }
}

// ---- admin dialogs ----
let editing = null;
function openFamily(f) {
  editing = f || null;
  const form = $('#family-form'); form.reset(); say(form, '');
  $('#family-title').textContent = f ? 'تعديل عائلة' : 'إضافة عائلة';
  if (f) for (const k of ['id', 'label', 'members', 'area']) form.elements[k].value = f[k];
  form.elements.id.readOnly = Boolean(f);
  $('#family-dialog').showModal();
}
$('#new-family').onclick = () => openFamily();
onSubmit($('#family-form'), async (f) => {
  await (editing ? api('PUT', `families/${editing.id}`, f) : api('POST', 'families', f));
  $('#family-dialog').close(); await show();
});
function openRecord(d) {
  editing = d;
  const form = $('#record-form'); say(form, '');
  $('#record-title').textContent = `${familyName(d.familyId)}، ${AID[d.aidType]}، ${d.cycle}`;
  form.elements.quantity.value = d.quantity; form.elements.notes.value = d.notes;
  $('#record-dialog').showModal();
}
onSubmit($('#record-form'), async (f) => {
  await api('PUT', `distributions/${editing.id}`, f);
  $('#record-dialog').close(); await show();
});
$$('.cancel').forEach((b) => { b.onclick = () => b.closest('dialog').close(); });

// ---- record a delivery, with an offline queue ----
const duplicateText = (d) => `مرفوض: ${familyName(d.familyId)} استلمت ${AID[d.aidType]} لشهر ${iso(d.cycle)} قبل هيك${d.existing ? ` (سجّله ${iso(d.existing.givenBy)}، ${when(d.existing.givenAt)})` : ''}.`;
const describe = (r) => `${familyName(r.familyId)}، ${AID[r.aidType]}، ${iso(r.cycle)}`;

onSubmit($('#give-form'), async (f) => {
  const form = $('#give-form');
  const familyId = f.family.trim().toUpperCase();
  if (!families.some((x) => x.id === familyId)) { say(form, 'اختاروا عائلة من القائمة.', true); return; }
  const record = {
    familyId, aidType: f.aidType, cycle: f.cycle, quantity: Number(f.quantity), notes: f.notes,
    requestId: Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join(''),
  };
  try {
    await api('POST', 'distributions', record);
    say(form, `تم الحفظ: ${describe(record)}.`);
  } catch (err) {
    if (err.code === 'duplicate_aid') { say(form, duplicateText({ ...record, existing: err.data.existing }), true); return; }
    if (err.code !== 'offline') throw err;
    saved.set('queue', [...saved.get('queue', []), { ...record, by: user.username }]);
    showQueue();
    say(form, 'انحفظ على الجهاز. رح ينبعت لما يرجع الإنترنت، ووقتها بنفحص التكرار.');
  }
  form.elements.family.value = ''; form.elements.notes.value = ''; form.elements.quantity.value = 1;
});

let syncing = false;
async function sync() {
  if (syncing || !user) return;
  syncing = true;
  // Each worker sends only their own records, so the "recorded by" name stays true.
  for (const r of saved.get('queue', []).filter((x) => x.by === user.username && !x.problem)) {
    const { by, ...record } = r;
    let problem = null;
    try { await api('POST', 'distributions', record); } catch (err) {
      if (['offline', 'server_error', 'not_signed_in'].includes(err.code)) break;
      problem = err.code === 'duplicate_aid' ? duplicateText({ ...record, existing: err.data.existing }) : errorText(err);
    }
    const rest = saved.get('queue', []);
    saved.set('queue', problem
      ? rest.map((x) => (x.requestId === r.requestId ? { ...x, problem } : x))
      : rest.filter((x) => x.requestId !== r.requestId));
  }
  syncing = false;
  showQueue();
}
function showQueue() {
  const queue = saved.get('queue', []).filter((x) => x.by === user?.username);
  $('#queue-box').hidden = !queue.length;
  $('#sync').hidden = !queue.some((x) => !x.problem);
  $('#queue').replaceChildren(...queue.map((r) => {
    const li = el('li', {}, el('strong', { textContent: describe(r) }), el('span', { className: r.problem ? 'bad' : '', textContent: r.problem || 'بانتظار الإنترنت' }));
    if (r.problem) li.append(el('div', { className: 'actions' }, button('فهمت، إزالة', () => {
      saved.set('queue', saved.get('queue', []).filter((x) => x.requestId !== r.requestId)); showQueue();
    })));
    return li;
  }));
}
$('#sync').onclick = sync;

// ---- start ----
$$('.aid-types').forEach((s) => {
  if (s.classList.contains('all')) s.append(el('option', { value: '', textContent: 'الكل' }));
  s.append(...Object.entries(AID).map(([value, textContent]) => el('option', { value, textContent })));
});
$('#give-form').elements.cycle.value = $('#missing-form').elements.cycle.value = thisMonth();
$('#missing-form').onchange = $('#records-form').onchange = show;
const network = () => { $('#offline').hidden = navigator.onLine; if (navigator.onLine) sync(); };
addEventListener('online', network); addEventListener('offline', network);

(async () => {
  try { user = await api('GET', 'me'); } catch (err) { user = err.code === 'offline' ? saved.get('user', null) : null; }
  network();
  if (user) await start(); else show();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
})();
