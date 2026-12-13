

(function (D) {
  'use strict';

  var LS_INDEX = 'edit-dashboard-projects-v1';
  var LS_PROJ = 'edit-dashboard-project-';

  var P = {
    list: [],
    where: '',
    dirty: false,
    diskAt: ''
  };

  function online() { return !!(D.Server && D.Server.online); }
  function E() { return D.state.editor; }
  function cur() { return D.state.project; }

  function newId() {
    return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  function lsIndex() {
    try { return JSON.parse(localStorage.getItem(LS_INDEX) || '[]'); }
    catch (e) { return []; }
  }

  function lsSetIndex(arr) {
    try { localStorage.setItem(LS_INDEX, JSON.stringify(arr)); }
    catch (e) {
      try {
        localStorage.setItem(LS_INDEX, JSON.stringify(arr.map(function (m) {
          var o = {}; Object.keys(m).forEach(function (k) { if (k !== 'thumb') o[k] = m[k]; });
          return o;
        })));
        D.warn('브라우저 저장 공간이 모자라 카드 썸네일을 지웠습니다. '
          + '대시보드.cmd 로 열면 프로젝트가 디스크에 저장됩니다.', 'project');
      } catch (e2) {
        D.error('프로젝트 목록 저장 실패: ' + e2.message, 'project');
      }
    }
  }

  var Store = {
    list: function () {
      if (!online()) {
        P.where = '브라우저 저장소 (서버 없이 열림)';
        return Promise.resolve(lsIndex());
      }
      return fetch('/api/projects').then(function (r) { return r.json(); })
        .then(function (d) {
          P.where = d.dir || '';
          return (d.projects || []).map(function (m) {
            if (m.hasThumb) m.thumb = '/api/project/thumb?id=' + encodeURIComponent(m.id)
              + '&t=' + encodeURIComponent(m.savedAt || '');
            return m;
          });
        });
    },

    read: function (id) {
      if (!online()) {
        try {
          var raw = localStorage.getItem(LS_PROJ + id);
          return Promise.resolve(raw ? JSON.parse(raw) : null);
        } catch (e) { return Promise.resolve(null); }
      }
      return fetch('/api/project?id=' + encodeURIComponent(id))
        .then(function (r) { return r.json(); })
        .then(function (d) { return d.ok ? d.project : null; });
    },

    save: function (id, meta, data, thumb) {
      if (!online()) {
        try { localStorage.setItem(LS_PROJ + id, JSON.stringify(data)); }
        catch (e) { return Promise.reject(new Error('브라우저 저장 공간 부족: ' + e.message)); }
        var idx = lsIndex().filter(function (m) { return m.id !== id; });
        var m2 = {}; Object.keys(meta).forEach(function (k) { m2[k] = meta[k]; });
        var old = lsIndex().filter(function (m) { return m.id === id; })[0];
        m2.thumb = thumb || (old && old.thumb) || '';
        idx.unshift(m2);
        lsSetIndex(idx);
        return Promise.resolve({ id: id });
      }
      return fetch('/api/project/save', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id, meta: meta, data: data, thumb: thumb || '' })
      }).then(function (r) { return r.json(); })
        .then(function (d) { if (!d.ok) throw new Error(d.error || '저장 실패'); return d; });
    },

    remove: function (id) {
      if (!online()) {
        try { localStorage.removeItem(LS_PROJ + id); } catch (e) {  }
        lsSetIndex(lsIndex().filter(function (m) { return m.id !== id; }));
        return Promise.resolve({ ok: true });
      }
      return fetch('/api/project/delete', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id })
      }).then(function (r) { return r.json(); });
    }
  };

  var migrated = false;
  function migrateToServer() {
    if (migrated || !online()) return Promise.resolve();
    migrated = true;
    var idx = lsIndex();
    if (!idx.length) return Promise.resolve();
    var jobs = idx.map(function (m) {
      var raw = null;
      try { raw = JSON.parse(localStorage.getItem(LS_PROJ + m.id) || 'null'); }
      catch (e) { raw = null; }
      if (!raw) return Promise.resolve();
      return Store.save(m.id, m, raw, m.thumb || '');
    });
    return Promise.all(jobs).then(function () {
      idx.forEach(function (m) {
        try { localStorage.removeItem(LS_PROJ + m.id); } catch (e) {  }
      });
      try { localStorage.removeItem(LS_INDEX); } catch (e) {  }
      D.info('브라우저에 있던 프로젝트 ' + idx.length + '개를 디스크로 옮겼습니다.', 'project');
    }).catch(function (e) {
      migrated = false;
      D.warn('프로젝트 옮기기 실패: ' + e.message, 'project');
    });
  }

  function metaOf() {
    var e = E();
    if (!cur().createdAt) cur().createdAt = new Date().toISOString();
    function roleOf(c) {
      var t = (e.tracks || []).filter(function (x) { return x.id === c.trackId; })[0];
      return (t && t.role) || '';
    }
    function contentEnd() {
      return (e.clips || []).reduce(function (m, c) {
        return Math.max(m, (c.start || 0) + (c.dur || 0));
      }, 0);
    }
    var vids = e.clips.filter(function (c) {
      return c.kind === 'video' && roleOf(c) !== 'background';
    });
    var caps = e.clips.filter(function (c) {
      return c.kind === 'caption' && roleOf(c) !== 'title';
    });
    return {
      id: cur().id,
      name: cur().name || '이름 없는 프로젝트',
      createdAt: cur().createdAt || new Date().toISOString(),
      savedAt: new Date().toISOString(),
      style: cur().style || D.state.ai.styleName || '',
      duration: D.round(contentEnd(), 2),
      cuts: vids.length,
      captions: caps.length,
      notes: (D.state.editNotes || []).length,
      source: (e.assets[0] || {}).name || '',
      assets: e.assets.length
    };
  }

  function captureThumb() {
    var W = 216, H = 384;
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.fillStyle = '#0e1116';
    g.fillRect(0, 0, W, H);

    var stage = D.$('#stage');
    var vidLayer = D.$('#vidLayer');
    var subLayer = D.$('#subLayer');
    if (!stage || !vidLayer) return '';
    var sb = stage.getBoundingClientRect();
    if (!sb.width || !sb.height) return '';
    var kx = W / sb.width, ky = H / sb.height;
    var drew = false;

    try {
      var boxes = Array.prototype.slice.call(vidLayer.children).sort(function (a, b) {
        return (+a.style.zIndex || 0) - (+b.style.zIndex || 0);
      });
      boxes.forEach(function (box) {
        var v = box.querySelector('video');
        if (!v || v.readyState < 2 || !v.videoWidth) return;
        var bb = box.getBoundingClientRect();
        var vb = v.getBoundingClientRect();
        if (!bb.width || !vb.width) return;
        var dx = (bb.left - sb.left) * kx, dy = (bb.top - sb.top) * ky;
        var dw = bb.width * kx, dh = bb.height * ky;

        if (getComputedStyle(v).objectFit === 'contain') {
          var sc = Math.min(dw / v.videoWidth, dh / v.videoHeight);
          var fw = v.videoWidth * sc, fh = v.videoHeight * sc;
          g.drawImage(v, dx + (dw - fw) / 2, dy + (dh - fh) / 2, fw, fh);
        } else {
          var sx = (bb.left - vb.left) / vb.width * v.videoWidth;
          var sy = (bb.top - vb.top) / vb.height * v.videoHeight;
          var sw = bb.width / vb.width * v.videoWidth;
          var sh = bb.height / vb.height * v.videoHeight;
          g.drawImage(v, sx, sy, sw, sh, dx, dy, dw, dh);
        }
        drew = true;
      });

      if (subLayer) {
        Array.prototype.forEach.call(subLayer.children, function (line) {
          var tx = line.querySelector('.sub-text');
          if (!tx || !tx.textContent) return;
          var face = tx.querySelector('.emph-fill') || tx;
          var edge = tx.querySelector('.emph-back') || tx;
          var text = face.textContent;
          if (!text) return;
          var tb = tx.getBoundingClientRect();
          var cs = getComputedStyle(face);
          var es = getComputedStyle(edge);
          var fs = parseFloat(cs.fontSize) * ky;
          if (!fs) return;
          g.font = cs.fontWeight + ' ' + fs + 'px ' + cs.fontFamily;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          var cx = (tb.left + tb.width / 2 - sb.left) * kx;
          var cy = (tb.top + tb.height / 2 - sb.top) * ky;
          var ow = parseFloat(es.webkitTextStrokeWidth) * ky;
          if (ow > 0) {
            g.lineWidth = ow;
            g.strokeStyle = es.webkitTextStrokeColor;
            g.lineJoin = 'round';
            g.strokeText(text, cx, cy);
          }
          var fill = cs.color;
          if (fill === 'rgba(0, 0, 0, 0)' || fill === 'transparent') {
            var m = /rgb\([^)]+\)/.exec(cs.backgroundImage || '');
            fill = m ? m[0] : '#ffffff';
          }
          g.fillStyle = fill;
          g.fillText(text, cx, cy);
          drew = true;
        });
      }

      if (!drew) return '';
      return cv.toDataURL('image/jpeg', 0.72);
    } catch (e) {
      return '';
    }
  }

  function ensureId() {
    if (!cur().id) {
      cur().id = newId();
      cur().createdAt = new Date().toISOString();
      if (!cur().name) cur().name = '이름 없는 프로젝트';
    }
    return cur().id;
  }

  function diskNewer(id) {
    if (!online() || !id) return Promise.resolve(false);
    var mine = P.diskAt || '';
    return fetch('/api/projects').then(function (r) { return r.json(); })
      .then(function (d) {
        var m = (d.projects || []).filter(function (x) { return x.id === id; })[0];
        return !!(m && m.savedAt && (!mine || m.savedAt > mine));
      }).catch(function () { return false; });
  }

  function save(opt) {
    opt = opt || {};
    var id = ensureId();
    if (opt.force) return doSave(id, opt);
    return diskNewer(id).then(function (newer) {
      if (!newer) return doSave(id, opt);
      D.warn('자동 저장을 건너뜁니다 - 프로젝트 폴더 쪽이 더 새것입니다. '
        + '다시 열면 새 편집을 읽어 옵니다: ' + cur().name, 'project');
      return null;
    });
  }

  function doSave(id, opt) {
    var meta = metaOf();
    var data = D.serialize();
    var thumb = opt.thumb === false ? '' : captureThumb();
    cur().savedAt = meta.savedAt;
    D.saveLocal();
    return Store.save(id, meta, data, thumb).then(function () {
      P.dirty = false;
      P.diskAt = meta.savedAt;
      D.state.diskAt = meta.savedAt;
      if (!opt.silent) {
        D.info('프로젝트 저장: ' + meta.name + ' (컷 ' + meta.cuts
          + ' · 자막 ' + meta.captions + ' · ' + D.fmtDur(meta.duration) + ')', 'project');
        D.toast('저장됨 - ' + meta.name);
      }
      paintChip();
      return meta;
    }).catch(function (e) {
      D.error('프로젝트 저장 실패: ' + e.message, 'project');
      throw e;
    });
  }

  function blank(name) {
    return {
      version: 1,
      project: { id: '', name: name || '새 프로젝트', createdAt: new Date().toISOString() },
      layout: null,
      editNotes: [],
      ai: {
        drops: { 'analyze.src': [], 'analyze.edited': [], 'apply.target': [], 'apply.assets': [] },
        styleName: '',
        styles: D.state.ai.styles || [],
        selectedStyleId: D.state.ai.selectedStyleId || null,
        prompt: '',
        langs: D.state.ai.langs || [],
        outputMode: 'each',
        policy: D.state.ai.policy || 'on-demand'
      },
      editor: {
        assets: [], tracks: [
          { id: D.uid('trk'), kind: 'caption', name: '자막 1', muted: false, locked: false },
          { id: D.uid('trk'), kind: 'video', name: '영상 1', muted: false, locked: false },
          { id: D.uid('trk'), kind: 'audio', name: '오디오 1', muted: false, locked: false }
        ],
        clips: [], duration: 60, pxPerSec: 60, playhead: 0, sync: true, snap: true
      }
    };
  }

  function hasContent() {
    if ((E().clips || []).length) return true;
    var r = (D.Feedback && D.Feedback.dump && D.Feedback.dump()) || D.state.review || {};
    if ((r.captions || []).length || (r.notes || []).length || (r.prompt || '').trim()) return true;
    var d = (D.state.ai && D.state.ai.drops) || {};
    return Object.keys(d).some(function (k) { return (d[k] || []).length; });
  }

  function stash() {
    if (!P.dirty) return Promise.resolve();
    if (!cur().id && !hasContent()) return Promise.resolve();
    return save({ silent: true }).catch(function () { return null; });
  }

  function create(name) {
    return stash().then(function () {
      var data = blank(name);
      D.applyState(data);
      return save({ silent: true, force: true }).then(function () {
        D.info('새 프로젝트: ' + cur().name, 'project');
        D.toast('새 프로젝트 - ' + cur().name);
        refresh();
        showManager(false);
        D.showView('ai');
      });
    });
  }

  function open(id) {
    return stash().then(function () {
      return Store.read(id);
    }).then(function (data) {
      if (!data) { D.error('프로젝트를 읽지 못했습니다: ' + id, 'project'); return; }
      if (!data.project) data.project = { id: id, name: '이름 없는 프로젝트' };
      data.project.id = id;
      D.applyState(data);
      D.saveLocal();
      P.dirty = false;
      P.diskAt = data.savedAt || '';
      D.info('프로젝트 열기: ' + cur().name + ' (컷 '
        + E().clips.filter(function (c) { return c.kind === 'video'; }).length
        + ' · 자막 ' + E().clips.filter(function (c) { return c.kind === 'caption'; }).length + ')', 'project');
      D.toast('열림 - ' + cur().name);
      showManager(false);
      D.showView('user');
    });
  }

  function remove(id, name) {
    D.modal.open({
      title: '프로젝트 삭제',
      body: '<p class="hint"><b>' + D.esc(name) + '</b> 을(를) 목록에서 지웁니다.'
        + (online() ? ' 파일은 projects\\_trash 폴더로 옮겨 두므로 되살릴 수 있습니다.'
          : ' 브라우저에 저장된 것이라 되살릴 수 없습니다.') + '</p>',
      buttons: [
        {
          label: '삭제', class: 'btn-danger', onClick: function () {
            Store.remove(id).then(function () {
              D.info('프로젝트 삭제: ' + name, 'project');
              if (id === cur().id) {
                D.applyState(blank('새 프로젝트'));
              }
              refresh();
            });
          }
        },
        { label: '취소' }
      ]
    });
  }

  function rename(id, name) {
    var inp = D.el('input', { class: 'inp', value: name });
    D.modal.open({
      title: '이름 바꾸기',
      body: inp,
      buttons: [
        {
          label: '바꾸기', class: 'btn-primary', onClick: function () {
            var v = inp.value.trim();
            if (!v) return false;
            if (id === cur().id) {
              cur().name = v;
              save({ silent: true, force: true }).then(refresh);
            } else {
              Store.read(id).then(function (data) {
                if (!data) return;
                data.project = data.project || {};
                data.project.name = v;
                var m = P.list.filter(function (x) { return x.id === id; })[0] || {};
                m.name = v; m.id = id;
                return Store.save(id, m, data, '');
              }).then(refresh);
            }
            D.info('이름 바꿈: ' + name + ' -> ' + v, 'project');
          }
        },
        { label: '취소' }
      ]
    });
    setTimeout(function () { inp.focus(); inp.select(); }, 30);
  }

  function duplicate(id, name) {
    Store.read(id).then(function (data) {
      if (!data) return;
      var nid = newId();
      data.project = data.project || {};
      data.project.id = nid;
      data.project.name = name + ' 사본';
      data.project.createdAt = new Date().toISOString();
      var m = P.list.filter(function (x) { return x.id === id; })[0] || {};
      var meta = {}; Object.keys(m).forEach(function (k) { meta[k] = m[k]; });
      meta.id = nid; meta.name = data.project.name;
      meta.createdAt = data.project.createdAt;
      meta.savedAt = new Date().toISOString();
      return Store.save(nid, meta, data, m.thumb && m.thumb.indexOf('data:') === 0 ? m.thumb : '');
    }).then(function () {
      D.info('프로젝트 복제: ' + name, 'project');
      refresh();
    });
  }

  function importFile() {
    D.pickFile('application/json,.json', false, function (files) {
      if (!files.length) return;
      D.readText(files[0]).then(function (txt) {
        var data;
        try { data = JSON.parse(txt); }
        catch (e) { D.error('프로젝트 JSON 파싱 실패: ' + e.message, 'project'); return; }
        var nm = (data.project && data.project.name)
          || files[0].name.replace(/(_project)?\.json$/i, '');
        data.project = {
          id: newId(), name: nm,
          createdAt: (data.project && data.project.createdAt) || new Date().toISOString(),
          style: (data.ai && data.ai.styleSel)
            || (data.project && data.project.style)
            || (data.ai && data.ai.styleName) || ''
        };
        stash().then(function () {
          D.applyState(data);
          return save({ silent: true, force: true });
        }).then(function () {
          D.info('프로젝트 불러옴: ' + nm + ' (' + files[0].name + ')', 'project');
          D.toast('불러옴 - ' + nm);
          refresh();
          showManager(false);
          D.showView('user');
        });
      });
    });
  }

  function exportFile() {
    var name = (cur().name || 'project').replace(/[\\/:*?"<>|]/g, '_');
    D.download(name + '_project.json', JSON.stringify(D.serialize(), null, 2), 'application/json');
  }

  var filter = '';

  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
      + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function ago(iso) {
    if (!iso) return '';
    var s = (Date.now() - new Date(iso).getTime()) / 1000;
    if (isNaN(s)) return '';
    if (s < 90) return '방금';
    if (s < 3600) return Math.round(s / 60) + '분 전';
    if (s < 86400) return Math.round(s / 3600) + '시간 전';
    if (s < 86400 * 30) return Math.round(s / 86400) + '일 전';
    return fmtDate(iso).slice(0, 10);
  }

  function card(m) {
    var isCur = m.id === cur().id;
    var el = D.el('article', { class: 'pcard' + (isCur ? ' is-current' : ''), title: m.name });

    var th = D.el('div', { class: 'pcard-thumb' });
    if (m.thumb) th.appendChild(D.el('img', { src: m.thumb, alt: '' }));
    else th.appendChild(D.el('div', { class: 'pcard-noimg', text: (m.name || '?').slice(0, 2) }));
    if (m.duration) th.appendChild(D.el('span', { class: 'pcard-dur', text: D.fmtDur(m.duration) }));
    if (isCur) th.appendChild(D.el('span', { class: 'pcard-open', text: '열려 있음' }));
    el.appendChild(th);

    var body = D.el('div', { class: 'pcard-body' }, [
      D.el('div', { class: 'pcard-name', text: m.name || '이름 없음' }),
      D.el('div', { class: 'pcard-style', text: m.style || '스타일 없음' }),
      D.el('div', {
        class: 'pcard-nums',
        text: '컷 ' + (m.cuts || 0) + ' · 자막 ' + (m.captions || 0)
          + (m.notes ? ' · 메모 ' + m.notes : '')
      }),
      D.el('div', { class: 'pcard-date', text: ago(m.savedAt), title: '수정 ' + fmtDate(m.savedAt) + '\n생성 ' + fmtDate(m.createdAt) })
    ]);
    el.appendChild(body);

    var acts = D.el('div', { class: 'pcard-acts' });
    function act(label, cls, fn) {
      var b = D.el('button', { class: 'btn btn-sm ' + (cls || ''), text: label });
      b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(); });
      acts.appendChild(b);
    }
    act('열기', 'btn-primary', function () { open(m.id); });
    act('이름', '', function () { rename(m.id, m.name); });
    act('복제', '', function () { duplicate(m.id, m.name); });
    act('삭제', 'btn-danger', function () { remove(m.id, m.name); });
    el.appendChild(acts);

    el.addEventListener('dblclick', function () { open(m.id); });
    return el;
  }

  function newCard() {
    var el = D.el('article', { class: 'pcard pcard-new' }, [
      D.el('div', { class: 'pcard-plus', html: '<svg class="i i-lg"><use href="#i-plus"/></svg>' }),
      D.el('div', { class: 'pcard-name', text: '새 프로젝트' }),
      D.el('div', { class: 'pcard-style', text: '빈 타임라인으로 시작' })
    ]);
    el.addEventListener('click', promptNew);
    return el;
  }

  function paintGrid() {
    var grid = D.$('#pmGrid');
    if (!grid) return;
    grid.innerHTML = '';
    grid.appendChild(newCard());
    var f = filter.trim().toLowerCase();
    var shown = P.list.filter(function (m) {
      if (!f) return true;
      return ((m.name || '') + ' ' + (m.style || '') + ' ' + (m.source || ''))
        .toLowerCase().indexOf(f) !== -1;
    });
    shown.forEach(function (m) { grid.appendChild(card(m)); });
    if (!P.list.length) {
      grid.appendChild(D.el('div', {
        class: 'pm-empty',
        text: '프로젝트 없음'
      }));
    } else if (!shown.length) {
      grid.appendChild(D.el('div', { class: 'pm-empty', text: '"' + filter + '"에 맞는 프로젝트가 없습니다.' }));
    }
    var c = D.$('#pmCount');
    if (c) c.textContent = P.list.length + '개' + (f ? ' 중 ' + shown.length + '개 표시' : '');
    var w = D.$('#pmWhere');
    if (w) {
      w.textContent = online()
        ? '저장 위치: ' + P.where
        : '저장 위치: 브라우저 (대시보드.cmd 로 열면 디스크에 저장됩니다)';
    }
  }

  function refresh() {
    return Store.list().then(function (arr) {
      P.list = arr || [];
      paintGrid();
      paintChip();
      return P.list;
    }).catch(function (e) {
      D.warn('프로젝트 목록을 읽지 못했습니다: ' + e.message, 'project');
    });
  }

  function promptNew() {
    var inp = D.el('input', { class: 'input', placeholder: '예: 고구마, 담아맷돌', value: '' });
    inp.style.marginTop = '10px';
    function make() { create(inp.value.trim() || '새 프로젝트'); }
    inp.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      make();
      D.modal.close();
    });
    D.modal.open({
      title: '새 프로젝트 추가',
      body: D.el('div', {}, [
        inp
      ]),
      buttons: [
        {
          label: '만들기', class: 'btn-primary', onClick: make
        },
        { label: '취소' }
      ]
    });
    setTimeout(function () { inp.focus(); }, 30);
  }

  var lastView = 'user';

  function showManager(on) {
    var v = D.$('#view-projects');
    if (!v) return;
    if (on) {
      var act = D.$$('.view.is-active')[0];
      if (act && act.id !== 'view-projects') lastView = act.id.replace('view-', '');
      D.$$('.view').forEach(function (x) { x.classList.toggle('is-active', x === v); });
      D.$$('.mtab').forEach(function (b) { b.classList.remove('is-active'); });
      refresh();
      var s = D.$('#pmSearch');
      if (s) setTimeout(function () { s.focus(); }, 30);
    } else if (v.classList.contains('is-active')) {
      D.showView(lastView);
    }
  }

  function isManagerOpen() {
    var v = D.$('#view-projects');
    return !!(v && v.classList.contains('is-active'));
  }

  function paintChip() {
    var chip = D.$('#projChip');
    if (!chip) return;
    var n = chip.querySelector('.pchip-name');
    var s = chip.querySelector('.pchip-sub');
    if (n) n.textContent = cur().name || '이름 없는 프로젝트';
    if (s) {
      s.textContent = (cur().style || D.state.ai.styleName || '스타일 없음')
        + (P.dirty ? ' · 저장 안 됨' : '');
    }
    chip.classList.toggle('is-dirty', P.dirty);
  }

  function bindMenu() {
    var btn = D.$('#btnMenu');
    var menu = D.$('#mainMenu');
    if (!btn || !menu) return;

    function close() { menu.hidden = true; btn.classList.remove('is-on'); }
    function toggle() {
      menu.hidden = !menu.hidden;
      btn.classList.toggle('is-on', !menu.hidden);
    }
    btn.addEventListener('click', function (ev) { ev.stopPropagation(); toggle(); });
    document.addEventListener('click', function () { if (!menu.hidden) close(); });
    menu.addEventListener('click', function (ev) { ev.stopPropagation(); });

    var acts = {
      'new': promptNew,
      manager: function () { showManager(true); },
      save: function () { save({ force: true }); },
      'export': exportFile,
      'import': importFile,
      clear: function () { D.resetProject(); }
    };
    D.$$('button[data-act]', menu).forEach(function (b) {
      b.addEventListener('click', function () {
        close();
        var f = acts[b.dataset.act];
        if (f) f();
      });
    });
  }

  function init() {
    bindMenu();

    var pmNew = D.$('#pmNew'); if (pmNew) pmNew.addEventListener('click', promptNew);
    var pmImp = D.$('#pmImport'); if (pmImp) pmImp.addEventListener('click', importFile);
    var pmBack = D.$('#pmBack'); if (pmBack) pmBack.addEventListener('click', function () { showManager(false); });
    var pmSearch = D.$('#pmSearch');
    if (pmSearch) pmSearch.addEventListener('input', function () { filter = pmSearch.value; paintGrid(); });
    var chip = D.$('#projChip');
    if (chip) chip.addEventListener('click', function () { showManager(true); });

    var base = D.touch;
    var timer = null;
    D.touch = function () {
      base();
      if (!P.dirty) { P.dirty = true; paintChip(); }
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (P.dirty && (cur().id || hasContent())) save({ silent: true }).then(paintChip);
      }, 20000);
    };

    var wasOnline = online();
    setInterval(function () {
      if (online() === wasOnline) return;
      wasOnline = online();
      if (wasOnline) migrateToServer().then(refresh);
      else refresh();
    }, 2000);

    if (online()) migrateToServer().then(refresh);
    else refresh();
  }

  P.init = init;
  P.save = save;
  P.create = create;
  P.open = open;
  P.refresh = refresh;
  P.blank = blank;
  P.promptNew = promptNew;
  P.importFile = importFile;
  P.exportFile = exportFile;
  P.showManager = showManager;
  P.isManagerOpen = isManagerOpen;
  P.paintChip = paintChip;
  P.ensureId = ensureId;
  P.markClean = function () { P.dirty = false; paintChip(); };

  D.Projects = P;
})(window.D);
