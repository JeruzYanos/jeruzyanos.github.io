(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var pad = function (n) { return String(n).padStart(2, '0'); };
  var todayISO = function () { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  var fmtTime = function (v) { return new Date(v).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }); };
  var fmtHM = function (hm) { return new Date('2000-01-01T' + String(hm).slice(0, 5) + ':00').toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  var fmtDate = function (iso) { return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); };
  var fmtShort = function (iso) { return new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); };

  /* ---------- connection ---------- */
  var cfg = window.SAA_CONFIG || {};
  var placeholder = !cfg.url || !cfg.key || /YOUR-PROJECT|YOUR-ANON/.test(cfg.url + cfg.key);
  if (placeholder || !window.supabase) {
    $('#loginView').hidden = true;
    $('#setupView').hidden = false;
    if (!placeholder) $('#setupMsg').textContent = 'The database library could not load. Check your internet connection and reload.';
    return;
  }
  var sb = window.supabase.createClient(cfg.url, cfg.key);

  /* ---------- state ---------- */
  var act = null, students = [], byLower = new Map(), checkins = new Map();
  var tab = 'in', loginRole = 'student', stuSession = null, adminEmail = '';
  var pollTimer = null, stuTimer = null, pollCount = 0, resultTimer = null, noteTimer = null, newArmed = false, mapRows = null, busy = {};

  function note(msg) {
    var el = $('#note'); el.textContent = msg;
    clearTimeout(noteTimer); noteTimer = setTimeout(function () { el.textContent = ''; }, 7000);
  }
  function need(r) { if (r.error) throw r.error; return r.data; }
  async function fetchAll(make) {
    var all = [], from = 0, step = 1000;
    for (;;) {
      var rows = need(await make().range(from, from + step - 1));
      all = all.concat(rows);
      if (rows.length < step) break;
      from += step;
    }
    return all;
  }

  /* ---------- views ---------- */
  function show(which) {
    $('#loginView').hidden = which !== 'login';
    $('#studentView').hidden = which !== 'student';
    $('#adminView').hidden = which !== 'admin';
  }
  function stopTimers() { clearInterval(pollTimer); clearInterval(stuTimer); pollTimer = stuTimer = null; }

  /* ---------- login ---------- */
  function setRole(r) {
    loginRole = r;
    $('#rStudent').setAttribute('aria-pressed', r === 'student');
    $('#rAdmin').setAttribute('aria-pressed', r === 'admin');
    $('#lUserLbl').textContent = r === 'student' ? 'Student ID' : 'Admin email';
    $('#lUser').placeholder = r === 'student' ? '2026-00002' : 'teacher@school.edu';
    $('#lUser').type = r === 'student' ? 'text' : 'email';
    $('#lPassLbl').textContent = r === 'student' ? 'PIN (only if you have one)' : 'Password';
    $('#lErr').textContent = '';
    $('#lUser').focus();
  }
  async function enterLogin() {
    stopTimers(); show('login'); setRole('student');
    try {
      var rows = need(await sb.rpc('current_activity'));
      var a = rows && rows[0];
      if (a) { $('#iName').textContent = a.name; $('#iWhen').textContent = fmtDate(a.event_date) + ' · Starts ' + fmtHM(a.start_time); }
      else { $('#iName').textContent = 'No activity yet'; $('#iWhen').textContent = ''; }
    } catch (e) { $('#iName').textContent = 'Attendance'; $('#iWhen').textContent = ''; }
  }
  $('#rStudent').addEventListener('click', function () { setRole('student'); });
  $('#rAdmin').addEventListener('click', function () { setRole('admin'); });
  $('#loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var u = $('#lUser').value.trim(), p = $('#lPass').value, err = $('#lErr'), btn = $('#lGo');
    if (!u) { err.textContent = loginRole === 'student' ? 'Enter your Student ID.' : 'Enter the admin email.'; return; }
    btn.disabled = true; err.textContent = '';
    try {
      if (loginRole === 'admin') {
        var r = await sb.auth.signInWithPassword({ email: u, password: p });
        if (r.error) { err.textContent = 'Wrong email or password.'; return; }
        $('#lUser').value = ''; $('#lPass').value = '';
        await enterAdmin();
      } else {
        var rows = need(await sb.rpc('student_login', { p_id: u, p_pin: p || null }));
        var st = rows && rows[0];
        if (!st) { err.textContent = 'Student ID or PIN not recognised. Check the number or ask your teacher.'; return; }
        stuSession = { id: st.id, name: st.name, section: st.section || '', pin: p || null };
        try { sessionStorage.setItem('saa-student', JSON.stringify(stuSession)); } catch (x) {}
        $('#lUser').value = ''; $('#lPass').value = '';
        enterStudent();
      }
    } catch (x) { err.textContent = 'Could not reach the database. Check your internet connection.'; }
    finally { btn.disabled = false; }
  });
  async function logout() {
    stopTimers();
    try { sessionStorage.removeItem('saa-student'); } catch (e) {}
    stuSession = null; act = null; students = []; checkins = new Map();
    try { await sb.auth.signOut(); } catch (e) {}
    enterLogin();
  }
  $('#aLogout').addEventListener('click', logout);
  $('#sLogout').addEventListener('click', logout);

  /* ---------- student dashboard ---------- */
  function enterStudent() {
    stopTimers(); show('student');
    $('#sWelcome').textContent = 'Welcome, ' + stuSession.name;
    $('#sMeta').textContent = stuSession.id + (stuSession.section ? ' · ' + stuSession.section : '');
    loadStudent();
    stuTimer = setInterval(function () { if (!document.hidden) loadStudent(); }, 20000);
  }
  async function loadStudent() {
    try {
      var rows = need(await sb.rpc('student_history', { p_id: stuSession.id, p_pin: stuSession.pin }));
      renderStudent(rows || []);
    } catch (e) { $('#sCount').textContent = 'Could not load your attendance. Check your internet connection.'; }
  }
  function renderStudent(arr) {
    $('#sCount').textContent = arr.length ? arr.length + (arr.length === 1 ? ' activity attended' : ' activities attended') : '';
    var h = arr.length ? '' : '<tr><td colspan="5" class="empty">No attendance recorded yet. Your activities appear here after you check in.</td></tr>';
    arr.forEach(function (r) {
      var late = r.status === 'late';
      h += '<tr><td class="ev">' + esc(r.event) + '</td><td>' + esc(fmtShort(r.event_date)) + '</td><td class="mono">' + esc(fmtTime(r.time_in)) + '</td><td class="mono">' +
        (r.time_out ? esc(fmtTime(r.time_out)) : '<span class="meta">Not logged out</span>') + '</td><td><span class="pill ' + (late ? 'late' : 'present') + '">' + (late ? 'Late' : 'Present') + '</span></td></tr>';
    });
    $('#sBody').innerHTML = h;
  }

  /* ---------- admin: loading ---------- */
  async function enterAdmin() {
    stopTimers(); show('admin');
    try { adminEmail = (await sb.auth.getUser()).data.user.email || ''; } catch (e) {}
    try { await loadAct(); await loadStudents(); await loadCheckins(); }
    catch (e) { note('Could not load data: ' + (e.message || e)); }
    render();
    if (!students.length) $('#dRoster').open = true;
    $('#sid').focus();
    pollCount = 0;
    pollTimer = setInterval(async function () {
      if (document.hidden) return;
      pollCount++;
      try { if (pollCount % 5 === 0) await loadStudents(); await loadCheckins(); render(); } catch (e) {}
    }, 6000);
  }
  async function loadAct() {
    var a = need(await sb.from('activities').select('*').eq('is_current', true).maybeSingle());
    if (!a) a = need(await sb.from('activities').insert({ name: 'Untitled activity', is_current: true }).select().single());
    act = a;
  }
  async function loadStudents() {
    students = await fetchAll(function () { return sb.from('students').select('*').order('id'); });
    byLower = new Map(); students.forEach(function (s) { byLower.set(s.id.toLowerCase(), s); });
  }
  async function loadCheckins() {
    var rows = await fetchAll(function () { return sb.from('checkins').select('*').eq('activity_id', act.id).order('id'); });
    checkins = new Map(); rows.forEach(function (c) { checkins.set(c.student_id, c); });
  }

  /* ---------- admin: logic ---------- */
  function lateAfterMs() { return new Date(act.event_date + 'T' + String(act.start_time).slice(0, 5) + ':00').getTime() + (Number(act.grace_minutes) || 0) * 60000; }
  function counts() {
    var p = 0, l = 0;
    checkins.forEach(function (c) { if (c.status === 'late') l++; else p++; });
    return { p: p, l: l, total: students.length, out: Math.max(0, students.length - p - l) };
  }
  function showResult(kind, label, name, detail) {
    var el = $('#result');
    el.className = 'result ' + kind;
    el.innerHTML = '<span class="st">' + esc(label) + '</span>' + (name ? '<span class="nm">' + esc(name) + '</span>' : '') + '<span class="dt">' + esc(detail) + '</span>';
    clearTimeout(resultTimer);
    resultTimer = setTimeout(function () { el.className = 'result'; el.innerHTML = '<span class="st">Ready</span><span class="dt">The next student can check in.</span>'; }, 6000);
  }
  async function checkIn(raw) {
    var key = String(raw || '').trim();
    if (!key || !act) return;
    var st = byLower.get(key.toLowerCase());
    if (!st) { showResult('bad', 'ID not found', '', 'No student has the ID "' + key + '". Check the number or add the student under Class roster.'); return; }
    var ex = checkins.get(st.id);
    if (ex) {
      if (!ex.time_out && Date.now() - new Date(ex.time_in).getTime() > 60000) {
        var u = await sb.from('checkins').update({ time_out: new Date().toISOString() }).eq('id', ex.id).select().single();
        if (u.error) { showResult('bad', 'Not saved', st.name, 'The time out could not be saved. Try again.'); return; }
        checkins.set(st.id, u.data); render();
        showResult('info', 'Logged out', st.name, 'Time out recorded at ' + fmtTime(u.data.time_out) + '.');
        return;
      }
      showResult('info', 'Already checked in', st.name, 'Checked in at ' + fmtTime(ex.time_in) + ' as ' + ex.status + (ex.time_out ? ', out at ' + fmtTime(ex.time_out) : '') + '.');
      return;
    }
    if (busy[st.id]) return;
    busy[st.id] = 1;
    var status = Date.now() <= lateAfterMs() ? 'present' : 'late';
    var r = await sb.from('checkins').insert({ activity_id: act.id, student_id: st.id, status: status }).select().single();
    delete busy[st.id];
    if (r.error) {
      if (r.error.code === '23505') { try { await loadCheckins(); render(); } catch (e) {} showResult('info', 'Already checked in', st.name, ''); }
      else showResult('bad', 'Not saved', st.name, 'The check-in could not be saved. Check your internet connection and try again.');
      return;
    }
    checkins.set(st.id, r.data); render();
    showResult(status === 'present' ? 'ok' : 'late', status === 'present' ? 'Present' : 'Late', st.name, (st.section ? st.section + ' · ' : '') + 'Checked in at ' + fmtTime(r.data.time_in) + '.');
  }

  /* ---------- admin: rendering ---------- */
  function render() {
    if (!act) return;
    $('#actName').textContent = act.name || 'Untitled activity';
    var la = new Date(lateAfterMs());
    $('#actMeta').textContent = fmtDate(act.event_date) + ' · Starts ' + fmtHM(act.start_time) + ' · Late after ' + la.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    var set = function (sel, v) { var el = $(sel); if (document.activeElement !== el && el.value !== String(v)) el.value = v; };
    set('#fName', act.name); set('#fDate', act.event_date); set('#fStart', String(act.start_time).slice(0, 5)); set('#fGrace', act.grace_minutes);
    renderStats(); renderRows(); renderRoster();
  }
  function renderStats() {
    var c = counts();
    var cell = function (cls, n, cap) { return '<div class="stat ' + cls + '"><div class="num">' + n + '</div><div class="cap">' + cap + '</div></div>'; };
    $('#stats').innerHTML = cell('p', c.p, 'Present') + cell('l', c.l, 'Late') + cell('o', c.out, 'Not yet in') + cell('t', c.total, 'On roster');
    var t = c.total || 1;
    $('#bar').innerHTML = '<i class="p" style="width:' + (c.p / t * 100) + '%"></i><i class="l" style="width:' + (c.l / t * 100) + '%"></i>';
  }
  function renderRows() {
    var c = counts();
    $('#tabIn').textContent = 'Checked in (' + (c.p + c.l) + ')';
    $('#tabOut').textContent = 'Not yet in (' + c.out + ')';
    $('#tabIn').setAttribute('aria-selected', tab === 'in');
    $('#tabOut').setAttribute('aria-selected', tab === 'out');
    var h = '';
    if (tab === 'in') {
      var arr = Array.from(checkins.values()).sort(function (a, b) { return new Date(b.time_in) - new Date(a.time_in); });
      if (!arr.length) h = '<li class="empty">Nobody has checked in yet. Scan or type an ID to record the first student.</li>';
      arr.forEach(function (r) {
        var s = byLower.get(String(r.student_id).toLowerCase()) || { name: r.student_id, section: '' };
        h += '<li class="row"><span class="time">' + esc(fmtTime(r.time_in)) + '</span><span class="who"><b>' + esc(s.name) + '</b><span class="sec">' + esc(r.student_id) + (s.section ? ' · ' + esc(s.section) : '') + (r.time_out ? ' · Out ' + esc(fmtTime(r.time_out)) : '') + '</span></span>' +
          '<span class="rowact"><span class="pill ' + (r.status === 'late' ? 'late' : 'present') + '">' + (r.status === 'late' ? 'Late' : 'Present') + '</span><button class="btn small" type="button" data-act="undo" data-id="' + r.id + '">Undo</button></span></li>';
      });
    } else {
      var out = students.filter(function (s) { return !checkins.has(s.id); }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
      if (!students.length) h = '<li class="empty">The class list is empty. Add students under Class roster below.</li>';
      else if (!out.length) h = '<li class="empty">Everyone on the roster has checked in.</li>';
      out.slice(0, 300).forEach(function (s) {
        h += '<li class="row"><span class="time mono">' + esc(s.id) + '</span><span class="who"><b>' + esc(s.name) + '</b><span class="sec">' + esc(s.section || '') + '</span></span>' +
          '<span class="rowact"><button class="btn small" type="button" data-act="manual" data-id="' + esc(s.id) + '">Mark present</button></span></li>';
      });
      if (out.length > 300) h += '<li class="empty">Showing the first 300 of ' + out.length + '.</li>';
    }
    $('#rows').innerHTML = h;
  }
  function syncSectionFilter() {
    var sel = $('#rSection'), cur = sel.value;
    var secs = Array.from(new Set(students.map(function (s) { return s.section || ''; }).filter(Boolean))).sort();
    var sig = secs.join('|');
    if (sel.dataset.sig !== sig) {
      sel.innerHTML = '<option value="">All sections</option>' + secs.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + '</option>'; }).join('');
      sel.dataset.sig = sig; sel.value = secs.indexOf(cur) >= 0 ? cur : '';
    }
  }
  function renderRoster() {
    syncSectionFilter();
    var q = ($('#rSearch').value || '').trim().toLowerCase(), sec = $('#rSection').value;
    var arr = students.filter(function (s) {
      return (!sec || (s.section || '') === sec) && (!q || String(s.name).toLowerCase().indexOf(q) >= 0 || String(s.id).toLowerCase().indexOf(q) >= 0);
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
    $('#rosterCount').textContent = 'Students (' + (arr.length === students.length ? students.length : arr.length + ' of ' + students.length) + ')';
    var h = arr.length ? '' : '<li class="empty">' + (students.length ? 'No students match that search.' : 'No students yet. Add one above, upload a CSV or paste a class list.') + '</li>';
    arr.slice(0, 200).forEach(function (s) {
      h += '<li class="row"><span class="time mono">' + esc(s.id) + '</span><span class="who"><b>' + esc(s.name) + '</b><span class="sec">' + esc(s.section || '') + (s.pin ? ' · PIN set' : '') + '</span></span>' +
        '<span class="rowact"><button class="btn small danger" type="button" data-act="remove" data-id="' + esc(s.id) + '">Remove</button></span></li>';
    });
    if (arr.length > 200) h += '<li class="empty">Showing the first 200. Search to narrow the list.</li>';
    $('#rosterRows').innerHTML = h;
  }

  /* ---------- admin: export ---------- */
  function buildCsv() {
    var q = function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var rows = [['Student ID', 'Name', 'Section', 'Status', 'Time in', 'Time out'].map(q).join(',')];
    students.slice().sort(function (a, b) { return String(a.section || '').localeCompare(String(b.section || '')) || String(a.name).localeCompare(String(b.name)); }).forEach(function (s) {
      var c = checkins.get(s.id);
      rows.push([s.id, s.name, s.section || '', c ? (c.status === 'late' ? 'Late' : 'Present') : 'Absent', c ? fmtTime(c.time_in) : '', c && c.time_out ? fmtTime(c.time_out) : ''].map(q).join(','));
    });
    return rows.join('\r\n');
  }
  $('#exportBtn').addEventListener('click', function () {
    var slug = (act.name || 'attendance').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'attendance';
    var blob = new Blob(['﻿' + buildCsv()], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'attendance-' + slug + '-' + act.event_date + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  });

  /* ---------- admin: roster import ---------- */
  async function upsertStudents(list, withPin, onProgress) {
    var seen = new Map();
    list.forEach(function (s) { seen.set(String(s.id).trim().toLowerCase(), s); });
    var uniq = Array.from(seen.values()), done = 0;
    for (var i = 0; i < uniq.length; i += 300) {
      var chunk = uniq.slice(i, i + 300).map(function (s) {
        var o = { id: String(s.id).trim(), name: s.name, section: s.section || '' };
        if (withPin) o.pin = s.pin || null;
        return o;
      });
      need(await sb.from('students').upsert(chunk, { onConflict: 'id' }));
      done += chunk.length;
      if (onProgress) onProgress(done, uniq.length);
    }
    return uniq;
  }
  $('#addForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    var id = $('#aId').value.trim(), name = $('#aName').value.trim(), sec = $('#aSec').value.trim();
    if (!id || !name) return;
    try {
      await upsertStudents([{ id: id, name: name, section: sec }], false);
      await loadStudents(); render();
      $('#aId').value = ''; $('#aName').value = ''; $('#aId').focus(); note(name + ' added to the roster.');
    } catch (x) { note('Could not add the student: ' + (x.message || x)); }
  });
  $('#importBtn').addEventListener('click', async function () {
    var list = [], skipped = 0;
    $('#paste').value.split(/\r?\n/).forEach(function (ln, i) {
      ln = ln.trim(); if (!ln) return;
      var parts = ln.split(/\t|,/).map(function (x) { return x.trim(); });
      if (i === 0 && /^(student\s*)?id$/i.test(parts[0])) return;
      if (parts.length < 2 || !parts[0] || !parts[1]) { skipped++; return; }
      list.push({ id: parts[0], name: parts[1], section: parts.slice(2).join(', ') });
    });
    var out = $('#importNote');
    if (!list.length) { out.textContent = 'Nothing to import. Use one line per student: ID, Name, Section.'; return; }
    try {
      var u = await upsertStudents(list, false, function (d, t) { out.textContent = 'Importing ' + d + ' of ' + t + '…'; });
      await loadStudents(); render();
      out.textContent = u.length + ' imported' + (skipped ? ', ' + skipped + ' lines skipped' : '') + '.';
      $('#paste').value = '';
    } catch (x) { out.textContent = 'Import failed: ' + (x.message || x); }
  });

  function parseCsv(text) {
    text = text.replace(/^﻿/, '');
    var first = text.split(/\r?\n/, 1)[0] || '';
    var tabs = (first.match(/\t/g) || []).length, semis = (first.match(/;/g) || []).length, commas = (first.match(/,/g) || []).length;
    var delim = tabs ? '\t' : (semis > commas ? ';' : ',');
    var rows = [], row = [], cur = '', inq = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (inq) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else inq = false; } else cur += c; }
      else if (c === '"') inq = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); });
  }
  function detectCols(head) {
    var h = head.map(function (c) { return c.trim().toLowerCase(); }), used = {};
    function find(list) {
      for (var r = 0; r < list.length; r++) for (var i = 0; i < h.length; i++) if (!used[i] && list[r].test(h[i])) { used[i] = 1; return i; }
      return -1;
    }
    var pin = find([/^pin$/, /passcode|password/]);
    var sec = find([/section/, /^sec\b/, /class/, /grade/, /year/, /strand/, /group/]);
    var id = find([/^(student[\s_.-]*)?(id|no\.?|number|lrn)$/, /\b(id|lrn)\b/, /number|no\./]);
    var name = find([/^(full[\s_-]*|student[\s_-]*)?name$/, /name/]);
    return { id: id, name: name, sec: sec, pin: pin };
  }
  function fillMapper() {
    var useHead = $('#mHeader').checked, n = 0;
    mapRows.slice(0, 50).forEach(function (r) { n = Math.max(n, r.length); });
    var opts = '';
    for (var i = 0; i < n; i++) {
      var t = useHead && mapRows[0][i] ? mapRows[0][i].trim() : '';
      opts += '<option value="' + i + '">' + esc('Column ' + (i + 1) + (t ? ': ' + t : '')) + '</option>';
    }
    $('#mId').innerHTML = opts; $('#mName').innerHTML = opts;
    $('#mSec').innerHTML = '<option value="-1">(no section column)</option>' + opts;
    $('#mPin').innerHTML = '<option value="-1">(no PIN column)</option>' + opts;
  }
  function getMap() { return { id: +$('#mId').value, name: +$('#mName').value, sec: +$('#mSec').value, pin: +$('#mPin').value }; }
  function setMap(m) { $('#mId').value = String(m.id); $('#mName').value = String(m.name); $('#mSec').value = String(m.sec); $('#mPin').value = String(m.pin); }
  function updatePreview() {
    var m = getMap(), start = $('#mHeader').checked ? 1 : 0, rows = mapRows.slice(start, start + 3);
    $('#mPreview').innerHTML = rows.length ? 'Preview:<br>' + rows.map(function (r) {
      return esc([r[m.id], r[m.name], m.sec >= 0 ? r[m.sec] : ''].map(function (x) { return (x || '').trim() || '(empty)'; }).join('  |  '));
    }).join('<br>') : 'No data rows after the header.';
  }
  function openMapper(rows, fname) {
    var out = $('#importNote');
    if (!rows.length) { out.textContent = 'That file has no rows.'; return; }
    mapRows = rows;
    var d = detectCols(rows[0]), looksHeader = d.id >= 0 || d.name >= 0 || d.sec >= 0;
    $('#mHeader').checked = looksHeader;
    fillMapper();
    var n = $('#mId').options.length;
    setMap({ id: d.id >= 0 ? d.id : 0, name: d.name >= 0 ? d.name : Math.min(1, n - 1), sec: d.sec >= 0 ? d.sec : (looksHeader ? -1 : (n > 2 ? 2 : -1)), pin: d.pin >= 0 ? d.pin : -1 });
    $('#mapInfo').textContent = fname + ' has ' + rows.length + ' rows and ' + n + ' columns. ' + (looksHeader && d.sec < 0 ? 'No column looked like a section. Pick one below if your file has it.' : 'Check that each field points to the right column.');
    $('#mapBox').hidden = false; out.textContent = ''; updatePreview();
  }
  async function importRows(rows, replace, map) {
    var out = $('#importNote'), list = [], skipped = 0;
    rows.forEach(function (r) {
      var id = (r[map.id] || '').trim(), nm = (r[map.name] || '').trim();
      if (!id || !nm) { skipped++; return; }
      list.push({ id: id, name: nm, section: map.sec >= 0 && r[map.sec] ? r[map.sec].trim() : '', pin: map.pin >= 0 && r[map.pin] ? r[map.pin].trim() : '' });
    });
    if (!list.length) { out.textContent = 'No students found. The file needs ID and Name columns.'; return; }
    try {
      var u = await upsertStudents(list, map.pin >= 0, function (d, t) { out.textContent = 'Importing ' + d + ' of ' + t + '…'; });
      var removed = 0;
      if (replace) {
        var keep = new Set(u.map(function (s) { return String(s.id).trim(); }));
        var existing = await fetchAll(function () { return sb.from('students').select('id').order('id'); });
        var gone = existing.map(function (s) { return s.id; }).filter(function (id) { return !keep.has(id); });
        for (var i = 0; i < gone.length; i += 100) { need(await sb.from('students').delete().in('id', gone.slice(i, i + 100))); removed += Math.min(100, gone.length - i); }
      }
      await loadStudents(); await loadCheckins(); render();
      out.textContent = u.length + ' students imported' + (skipped ? ', ' + skipped + ' rows skipped' : '') + (removed ? ', ' + removed + ' old students removed' : '') + '.';
    } catch (x) { out.textContent = 'Import failed: ' + (x.message || x); }
  }
  $('#csvFile').addEventListener('change', async function (e) {
    var f = e.target.files && e.target.files[0];
    if (!f) return;
    $('#importNote').textContent = 'Reading ' + f.name + '…';
    try { openMapper(parseCsv(await f.text()), f.name); } catch (err) { $('#importNote').textContent = 'Could not read that file.'; }
    e.target.value = '';
  });
  ['#mId', '#mName', '#mSec', '#mPin'].forEach(function (s) { $(s).addEventListener('change', updatePreview); });
  $('#mHeader').addEventListener('change', function () { var m = getMap(); fillMapper(); setMap(m); updatePreview(); });
  $('#mCancel').addEventListener('click', function () { $('#mapBox').hidden = true; mapRows = null; $('#importNote').textContent = ''; });
  $('#mGo').addEventListener('click', async function () {
    if (!mapRows) return;
    var m = getMap(), out = $('#importNote');
    if (m.id === m.name) { out.textContent = 'Choose different columns for ID and Name.'; return; }
    var rows = $('#mHeader').checked ? mapRows.slice(1) : mapRows, btn = $('#mGo');
    btn.disabled = true;
    try { await importRows(rows, $('#replaceRoster').checked, m); } finally { btn.disabled = false; }
    $('#mapBox').hidden = true; mapRows = null;
  });
  $('#rSearch').addEventListener('input', renderRoster);
  $('#rSection').addEventListener('change', renderRoster);

  /* ---------- admin: events ---------- */
  $('#scanForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var inp = $('#sid'), v = inp.value; inp.value = '';
    checkIn(v).then(function () { inp.focus(); });
  });
  var armTimers = {};
  document.addEventListener('click', async function (e) {
    var t = e.target.closest('[data-tab],[data-act]'); if (!t) return;
    if (t.dataset.tab) { tab = t.dataset.tab; renderRows(); return; }
    var a = t.dataset.act, id = t.dataset.id;
    try {
      if (a === 'undo') { need(await sb.from('checkins').delete().eq('id', Number(id))); await loadCheckins(); render(); }
      if (a === 'manual') checkIn(id);
      if (a === 'remove') {
        if (!t.dataset.armed) {
          t.dataset.armed = '1'; t.textContent = 'Confirm remove';
          armTimers[id] = setTimeout(function () { t.dataset.armed = ''; t.textContent = 'Remove'; }, 4000);
          return;
        }
        clearTimeout(armTimers[id]);
        need(await sb.from('students').delete().eq('id', id));
        await loadStudents(); await loadCheckins(); render();
      }
    } catch (x) { note('Could not save that change: ' + (x.message || x)); }
  });
  [['#fName', function (v) { return { name: v.trim() || 'Untitled activity' }; }],
   ['#fDate', function (v) { return v ? { event_date: v } : null; }],
   ['#fStart', function (v) { return v ? { start_time: v } : null; }],
   ['#fGrace', function (v) { return { grace_minutes: Math.max(0, Math.min(240, parseInt(v, 10) || 0)) }; }]
  ].forEach(function (p) {
    $(p[0]).addEventListener('change', async function (e) {
      var patch = p[1](e.target.value); if (!patch || !act) return;
      var r = await sb.from('activities').update(patch).eq('id', act.id).select().single();
      if (r.error) note('Could not save the setting: ' + r.error.message); else { act = r.data; render(); }
    });
  });
  $('#newSession').addEventListener('click', async function () {
    var b = $('#newSession');
    if (!newArmed) {
      newArmed = true; b.textContent = 'Confirm: start an empty roll'; b.classList.add('danger');
      setTimeout(function () { newArmed = false; b.textContent = 'Start a new activity'; b.classList.remove('danger'); }, 5000);
      return;
    }
    newArmed = false; b.textContent = 'Start a new activity'; b.classList.remove('danger');
    try {
      need(await sb.from('activities').update({ is_current: false }).eq('is_current', true));
      act = need(await sb.from('activities').insert({ name: 'New activity', event_date: todayISO(), start_time: act.start_time, grace_minutes: act.grace_minutes, is_current: true }).select().single());
      checkins = new Map(); render();
      $('#fName').focus(); $('#fName').select();
      note('New activity started. Rename it above. The roll is empty.');
    } catch (x) { note('Could not start a new activity: ' + (x.message || x)); try { await loadAct(); await loadCheckins(); render(); } catch (y) {} }
  });

  /* ---------- clock ---------- */
  function tick() {
    var d = new Date();
    $('#clock').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    $('#clockDate').textContent = d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  }
  tick(); setInterval(tick, 1000);

  /* ---------- start ---------- */
  (async function boot() {
    try {
      var s = (await sb.auth.getSession()).data.session;
      if (s) { await enterAdmin(); return; }
    } catch (e) {}
    try { var st = JSON.parse(sessionStorage.getItem('saa-student')); if (st && st.id) { stuSession = st; enterStudent(); return; } } catch (e) {}
    enterLogin();
  })();
})();
