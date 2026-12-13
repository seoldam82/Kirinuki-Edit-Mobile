(function (D) {
  'use strict';

  var E = D.state.editor;
  var stage, stageEmpty, subLayer, vidLayer, hitLayer;
  var audioPool = Object.create(null);
  var vidPool = Object.create(null);
  function poolKey(c) { return c.trackId + '|' + (c.assetId || 'none'); }
  var playing = false, rafId = null, lastTs = 0;
  var curVideoClipId = null;

  function assetUrl(a) {
    if (a._url) return a._url;
    var f = D.files[a.fid];
    if (f) {
      a._url = URL.createObjectURL(f);
      return a._url;
    }
    if (a.path && D.Server && D.Server.online) {
      a._url = '/api/file?path=' + encodeURIComponent(a.path);
      return a._url;
    }
    return null;
  }

  function probe(a) {
    var url = assetUrl(a);
    if (!url || (a.kind !== 'video' && a.kind !== 'audio')) return Promise.resolve(a);
    return new Promise(function (res) {
      var m = document.createElement(a.kind === 'video' ? 'video' : 'audio');
      m.preload = 'metadata';
      m.onloadedmetadata = function () {
        a.duration = D.round(m.duration || 0, 3);
        res(a);
      };
      m.onerror = function () {
        D.warn('길이를 읽지 못했습니다: ' + a.name, 'asset');
        res(a);
      };
      m.src = url;
    });
  }

  function addNodes(nodes, opt) {
    opt = opt || {};
    var files = D.flatten(nodes);
    if (!files.length) { D.warn('추가할 파일이 없습니다.', 'asset'); return Promise.resolve([]); }

    var added = [];
    files.forEach(function (n) {
      if (E.assets.some(function (a) { return a.path === n.path && a.size === n.size; })) return;
      var a = {
        id: D.uid('as'), fid: n.fid, kind: n.kind, name: n.name, path: n.path,
        size: n.size, duration: null, rows: null
      };
      E.assets.push(a);
      added.push(a);
    });

    D.info('선택 목록에 ' + added.length + '개 추가 (영상 ' +
      added.filter(function (a) { return a.kind === 'video'; }).length + ', 오디오 ' +
      added.filter(function (a) { return a.kind === 'audio'; }).length + ', 자막 ' +
      added.filter(function (a) { return a.kind === 'caption'; }).length + ')', 'asset');

    renderBin();
    return Promise.all(added.map(probe)).then(function () {
      renderBin();
      D.touch();
      if (opt.then) opt.then(added);
      return added;
    });
  }

  function renderBin() {
    var wrap = D.$('#binGroups');
    wrap.innerHTML = '';
    var groups = { video: [], audio: [], caption: [], other: [] };
    E.assets.forEach(function (a) { (groups[a.kind] || groups.other).push(a); });

    Object.keys(groups).forEach(function (kind) {
      var list = groups[kind];
      if (!list.length) return;
      var g = D.el('div', { class: 'bin-group' });
      var title = D.el('div', { class: 'bin-group-title' });
      title.appendChild(D.icon(D.KIND_ICON[kind]));
      title.appendChild(D.el('span', { text: D.KIND_LABEL[kind] }));
      title.appendChild(D.el('span', { class: 'cnt', text: list.length }));
      g.appendChild(title);

      list.forEach(function (a) {
        var it = D.el('div', { class: 'bin-item k-' + a.kind, draggable: 'true', title: a.path });
        it.appendChild(D.icon(D.KIND_ICON[a.kind]));
        it.appendChild(D.el('span', { class: 'name', text: a.name }));
        it.appendChild(D.el('span', {
          class: 'meta',
          text: a.duration ? D.fmtDur(a.duration) : (a.rows ? a.rows.length + '행' : D.fmtBytes(a.size))
        }));
        var rm = D.el('button', { class: 'rm', title: '제거' });
        rm.appendChild(D.icon('x'));
        rm.addEventListener('click', function (ev) {
          ev.stopPropagation();
          E.assets = E.assets.filter(function (x) { return x.id !== a.id; });
          D.warn('선택 목록에서 제거: ' + a.name, 'asset');
          renderBin(); D.touch();
        });
        it.appendChild(rm);

        it.addEventListener('dragstart', function (ev) {
          ev.dataTransfer.setData('text/x-asset-id', a.id);
          ev.dataTransfer.effectAllowed = 'copy';
          it.classList.add('is-dragging');
        });
        it.addEventListener('dragend', function () { it.classList.remove('is-dragging'); });
        it.addEventListener('dblclick', function () { placeAsset(a, null, E.playhead); });
        g.appendChild(it);
      });
      wrap.appendChild(g);
    });

    if (!E.assets.length) {
      wrap.appendChild(D.el('p', { class: 'empty-note', text: '아직 선택된 파일이 없습니다.' }));
    }
  }

  function firstTrack(kind) {
    return D.TL.tracks().filter(function (t) { return t.kind === kind && !t.locked; })[0] || D.TL.addTrack(kind);
  }

  function placeAsset(a, trackId, at) {
    at = Math.max(0, at || 0);

    if (a.kind === 'caption') { importCsvAsset(a); return; }

    if (a.kind === 'video') {
      var vt = trackId && D.TL.track(trackId) && D.TL.track(trackId).kind === 'video' ? D.TL.track(trackId) : firstTrack('video');
      var at2 = at;
      var gid = D.uid('grp');
      var dur = a.duration || 5;
      D.TL.addClip({ trackId: vt.id, name: a.name, assetId: a.id, start: at2, dur: dur, groupId: gid, srcDur: a.duration });
      var au = firstTrack('audio');
      D.TL.addClip({ trackId: au.id, name: a.name + ' (오디오)', assetId: a.id, start: at2, dur: dur, groupId: gid, srcDur: a.duration });
      D.info('영상 배치: ' + a.name + ' @ ' + D.fmtTime(at2) + ' (' + D.fmtDur(dur) + ') · 영상 + 오디오 동기화 그룹', 'edit');
      D.TL.render(); D.TL.changed();
      return;
    }

    if (a.kind === 'audio') {
      var tt = trackId && D.TL.track(trackId) && (D.TL.track(trackId).kind === 'audio' || D.TL.track(trackId).kind === 'sfx')
        ? D.TL.track(trackId) : firstTrack('audio');
      D.TL.addClip({ trackId: tt.id, name: a.name, assetId: a.id, start: at, dur: a.duration || 3, srcDur: a.duration });
      D.info('오디오 배치: ' + a.name + ' @ ' + D.fmtTime(at) + ' (' + tt.name + ')', 'edit');
      D.TL.render(); D.TL.changed();
      return;
    }

    D.warn('타임라인에 놓을 수 없는 형식입니다: ' + a.name, 'edit');
  }

  function captionTracks() {
    return D.TL.tracks().filter(function (t) { return t.kind === 'caption'; });
  }

  function addCaptionAtPlayhead() {
    var t = firstTrack('caption');
    var start = D.round(E.playhead, 3);
    var others = D.TL.clipsOf(t.id)
      .filter(function (c) { return c.start > start; })
      .sort(function (a, b) { return a.start - b.start; });
    var room = others.length ? others[0].start - start : 1.6;
    var overlap = D.TL.clipsOf(t.id).filter(function (c) {
      return start >= c.start && start < c.start + c.dur;
    })[0];
    if (overlap) {
      D.warn('재생헤드에 이미 자막이 있습니다. 그 자막을 고르거나 재생헤드를 옮기세요.', 'caption');
      D.TL.select([overlap.id]);
      return;
    }
    var c = D.TL.addClip({
      trackId: t.id, name: '자막', start: start,
      dur: Math.max(0.3, Math.min(1.6, room - 0.02)),
      speaker: '방송인', text: ''
    });
    if (!c) return;
    D.TL.render();
    D.TL.select([c.id]);
    D.TL.changed();
    D.info('자막을 추가했습니다 (' + D.fmtTime(c.start) + '). 인스펙터에서 내용을 적으세요.', 'caption');
  }

  var clipboard = [];

  function snapshot(c) {
    return {
      trackId: c.trackId, kind: c.kind, name: c.name, assetId: c.assetId,
      groupId: c.groupId, start: c.start, dur: c.dur, offset: c.offset,
      srcDur: c.srcDur, volume: c.volume, opacity: c.opacity,
      speaker: c.speaker, text: c.text,
      style: c.style ? JSON.parse(JSON.stringify(c.style)) : null
    };
  }

  function copySelected() {
    var sel = D.TL.selected();
    if (!sel.length) { D.warn('복사할 클립을 먼저 고르세요.', 'edit'); return; }
    var want = {};
    sel.forEach(function (c) {
      want[c.id] = c;
      if (c.groupId) {
        E.clips.forEach(function (x) { if (x.groupId === c.groupId) want[x.id] = x; });
      }
    });
    clipboard = Object.keys(want).map(function (k) { return snapshot(want[k]); });
    D.info('클립 ' + clipboard.length + '개를 복사했습니다. Ctrl+V로 재생헤드에 붙여넣습니다.', 'edit');
    D.toast('클립 ' + clipboard.length + '개 복사됨');
  }

  function pasteAtPlayhead() {
    if (!clipboard.length) { D.warn('복사한 클립이 없습니다. 먼저 Ctrl+C로 복사하세요.', 'edit'); return; }
    var base = clipboard.reduce(function (m, c) { return Math.min(m, c.start); }, Infinity);
    var at = D.round(E.playhead, 3);
    var newGroup = {};
    var made = [];
    var moved = 0;
    clipboard.forEach(function (c) {
      var trk = D.TL.track(c.trackId);
      if (!trk) { trk = firstTrack(c.kind); moved += 1; }
      var gid = null;
      if (c.groupId) {
        if (!newGroup[c.groupId]) newGroup[c.groupId] = D.uid('grp');
        gid = newGroup[c.groupId];
      }
      var n = D.TL.addClip({
        trackId: trk.id, name: c.name, assetId: c.assetId, groupId: gid,
        start: D.round(at + (c.start - base), 3), dur: c.dur, offset: c.offset,
        srcDur: c.srcDur, volume: c.volume, opacity: c.opacity,
        speaker: c.speaker, text: c.text,
        style: c.style ? JSON.parse(JSON.stringify(c.style)) : null
      });
      if (n) made.push(n.id);
    });
    D.TL.render();
    D.TL.select(made);
    D.TL.changed();
    D.info('클립 ' + made.length + '개를 ' + D.fmtTime(at) + '에 붙여넣었습니다.'
      + (moved ? ' (없어진 트랙 ' + moved + '개는 같은 종류의 첫 트랙으로 갔습니다)' : ''), 'edit');
  }

  function duplicateSelected() {
    var sel = D.TL.selected();
    if (!sel.length) { D.warn('복제할 클립을 먼저 고르세요.', 'edit'); return; }
    var want = {};
    sel.forEach(function (c) {
      want[c.id] = c;
      if (c.groupId) {
        E.clips.forEach(function (x) { if (x.groupId === c.groupId) want[x.id] = x; });
      }
    });
    var list = Object.keys(want).map(function (k) { return want[k]; });
    var end = list.reduce(function (m, c) { return Math.max(m, c.start + c.dur); }, 0);
    var min = list.reduce(function (m, c) { return Math.min(m, c.start); }, Infinity);
    var shift = D.round(end - min, 3);
    var newGroup = {};
    var made = [];
    list.forEach(function (c) {
      var gid = null;
      if (c.groupId) {
        if (!newGroup[c.groupId]) newGroup[c.groupId] = D.uid('grp');
        gid = newGroup[c.groupId];
      }
      var n = D.TL.addClip({
        trackId: c.trackId, name: c.name, assetId: c.assetId, groupId: gid,
        start: D.round(c.start + shift, 3), dur: c.dur, offset: c.offset,
        srcDur: c.srcDur, volume: c.volume, opacity: c.opacity,
        speaker: c.speaker, text: c.text,
        style: c.style ? JSON.parse(JSON.stringify(c.style)) : null
      });
      if (n) made.push(n.id);
    });
    D.TL.render();
    D.TL.select(made);
    D.TL.changed();
    D.info('클립 ' + made.length + '개를 복제했습니다 (뒤로 ' + shift.toFixed(2) + '초).', 'edit');
  }

  function rowsToClips(rows, trackId) {
    rows.forEach(function (r) {
      D.TL.addClip({
        trackId: trackId, name: '자막', start: r.start, dur: Math.max(0.1, r.end - r.start),
        speaker: r.speaker, text: r.text
      });
    });
  }

  function importRows(rows, mode, trackId, srcName) {
    var tid = trackId;
    if (mode === 'new' || !tid) {
      var t = D.TL.addTrack('caption', '자막 (' + (srcName || 'CSV') + ')', true);
      tid = t.id;
    }

    if (mode === 'replace') {
      var old = D.TL.clipsOf(tid);
      D.TL.removeClips(old.map(function (c) { return c.id; }));
      rowsToClips(rows, tid);
      D.info('CSV 반영(교체): ' + rows.length + '행 · 기존 ' + old.length + '개 클립 제거', 'csv');
    } else if (mode === 'merge') {
      var existing = D.TL.clipsOf(tid).slice().sort(function (a, b) { return a.start - b.start; });
      var used = {}, upd = 0, add = 0, moved = 0;
      rows.forEach(function (r) {
        var hit = null, bd = 0.35;
        existing.forEach(function (c) {
          if (used[c.id]) return;
          var d = Math.abs(c.start - r.start);
          if (d < bd) { bd = d; hit = c; }
        });
        if (hit) {
          used[hit.id] = 1;
          if (hit.text !== r.text || hit.speaker !== r.speaker) upd += 1;
          if (Math.abs(hit.start - r.start) > 0.001 || Math.abs(hit.dur - (r.end - r.start)) > 0.001) moved += 1;
          hit.text = r.text; hit.speaker = r.speaker;
          hit.name = (r.text || '').slice(0, 20) || '자막';
          hit.start = r.start; hit.dur = Math.max(0.1, r.end - r.start);
        } else {
          D.TL.addClip({ trackId: tid, name: '자막', start: r.start, dur: Math.max(0.1, r.end - r.start), speaker: r.speaker, text: r.text });
          add += 1;
        }
      });
      var orphan = existing.filter(function (c) { return !used[c.id]; });
      D.info('CSV 수정 반영: 갱신 ' + upd + '개, 시간 변경 ' + moved + '개, 신규 ' + add + '개', 'csv');
      if (orphan.length) D.warn('CSV에 없는 기존 자막 ' + orphan.length + '개는 그대로 두었습니다.', 'csv');
    } else {
      rowsToClips(rows, tid);
      D.info('CSV 불러오기: ' + rows.length + '행을 새 자막 트랙에 추가', 'csv');
    }

    D.TL.render();
    D.TL.changed();
  }

  function importCsvText(text, srcName) {
    var res = D.CSV.parseSubtitles(text);
    if (!res.rows.length) { D.error('CSV에서 자막 행을 찾지 못했습니다: ' + srcName, 'csv'); return; }
    res.warnings.slice(0, 5).forEach(function (w) { D.warn(w, 'csv'); });
    if (res.warnings.length > 5) D.warn('그 외 경고 ' + (res.warnings.length - 5) + '건', 'csv');

    var tracks = captionTracks();
    var body = D.el('div', {});
    body.appendChild(D.el('p', {
      class: 'hint',
      text: srcName + ' · ' + res.rows.length + '행 (' + D.fmtTime(res.rows[0].start) + ' ~ ' +
        D.fmtTime(res.rows[res.rows.length - 1].end) + ')'
    }));

    var modeSel = D.el('select', { class: 'input' });
    modeSel.appendChild(D.el('option', { value: 'new', text: '새 자막 트랙으로 열기' }));
    if (tracks.length) {
      modeSel.appendChild(D.el('option', { value: 'merge', text: '수정 내용 반영 (시간 기준 매칭)' }));
      modeSel.appendChild(D.el('option', { value: 'replace', text: '선택 트랙 통째로 교체' }));
    }
    var trackSel = D.el('select', { class: 'input' });
    tracks.forEach(function (t) { trackSel.appendChild(D.el('option', { value: t.id, text: t.name })); });
    trackSel.disabled = true;
    modeSel.addEventListener('change', function () { trackSel.disabled = modeSel.value === 'new'; });

    var f1 = D.el('div', { class: 'field' });
    f1.appendChild(D.el('label', { class: 'field-label', text: '반영 방식' }));
    f1.appendChild(modeSel);
    var f2 = D.el('div', { class: 'field' });
    f2.appendChild(D.el('label', { class: 'field-label', text: '대상 트랙' }));
    f2.appendChild(trackSel);
    body.appendChild(f1);
    if (tracks.length) body.appendChild(f2);

    var pre = D.el('pre', {
      text: res.rows.slice(0, 12).map(function (r) {
        return D.fmtTime(r.start) + '  ' + D.fmtTime(r.end) + '  ' + (r.speaker || '-') + '  ' + r.text;
      }).join('\n') + (res.rows.length > 12 ? '\n... 외 ' + (res.rows.length - 12) + '행' : '')
    });
    body.appendChild(pre);

    D.modal.open({
      title: '자막 CSV 열기',
      body: body,
      buttons: [
        {
          label: '반영', class: 'btn-primary', onClick: function () {
            importRows(res.rows, modeSel.value, modeSel.value === 'new' ? null : trackSel.value, srcName);
          }
        },
        { label: '취소' }
      ]
    });
  }

  function importCsvAsset(a) {
    var f = D.files[a.fid];
    if (!f) { D.error('원본 파일이 없습니다. 다시 드랍하세요: ' + a.name, 'csv'); return; }
    D.readText(f).then(function (t) {
      a.rows = D.CSV.parseSubtitles(t).rows;
      renderBin();
      importCsvText(t, a.name);
    }).catch(function (e) { D.error('CSV 읽기 실패: ' + e.message, 'csv'); });
  }

  function activeClips(kind) {
    var t = E.playhead;
    return E.clips.filter(function (c) {
      var tr = D.TL.track(c.trackId);
      return tr && !tr.muted && c.kind === kind && t >= c.start && t < c.start + c.dur;
    });
  }

  function trackOrder() {
    return D.TL.tracks().map(function (t) { return t.id; });
  }

  function topVideoClip() {
    var list = activeClips('video');
    if (!list.length) return null;
    var order = trackOrder();
    list.sort(function (a, b) { return order.indexOf(a.trackId) - order.indexOf(b.trackId); });
    return list[0];
  }

  function assetOf(c) {
    return E.assets.filter(function (x) { return x.id === c.assetId; })[0] || null;
  }

  function srcTime(c) {
    var t = c.offset + (E.playhead - c.start);
    if (c.loop && c.srcDur > 0.1) t = t % c.srcDur;
    return Math.max(0, t);
  }

  function canvasSize() {
    var lay = D.state.layout || {};
    return [(lay.canvas && lay.canvas[0]) || 1080, (lay.canvas && lay.canvas[1]) || 1920];
  }

  function cropOf(c) {
    var r = c.crop;
    if (!r) return null;
    var x = D.clamp(r.x || 0, 0, 0.999), y = D.clamp(r.y || 0, 0, 0.999);
    var w = D.clamp(r.w === undefined ? 1 : r.w, 0.001, 1 - x);
    var h = D.clamp(r.h === undefined ? 1 : r.h, 0.001, 1 - y);
    if (x === 0 && y === 0 && w === 1 && h === 1) return null;
    return { x: x, y: y, w: w, h: h };
  }

  function placeFrame(wrap, el, frame, crop) {
    var cs = canvasSize(), cw = cs[0], ch = cs[1];
    if (frame) {
      wrap.style.left = (frame.x / cw * 100) + '%';
      wrap.style.top = (frame.y / ch * 100) + '%';
      wrap.style.width = (frame.w / cw * 100) + '%';
      wrap.style.height = (frame.h / ch * 100) + '%';
    } else {
      wrap.style.left = '0'; wrap.style.top = '0';
      wrap.style.width = '100%'; wrap.style.height = '100%';
    }
    if (crop) {
      el.style.left = (-crop.x / crop.w * 100) + '%';
      el.style.top = (-crop.y / crop.h * 100) + '%';
      el.style.width = (100 / crop.w) + '%';
      el.style.height = (100 / crop.h) + '%';
      el.style.objectFit = 'fill';
    } else {
      el.style.left = '0'; el.style.top = '0';
      el.style.width = '100%'; el.style.height = '100%';
      el.style.objectFit = frame ? 'fill' : 'contain';
    }
  }

  function hasOwnAudioTrack(c) {
    return E.clips.some(function (x) {
      return (x.kind === 'audio' || x.kind === 'sfx')
        && x.assetId === c.assetId && x.groupId && x.groupId === c.groupId;
    });
  }

  function syncVideos() {
    var list = activeClips('video');
    var order = trackOrder();
    list.sort(function (a, b) { return order.indexOf(b.trackId) - order.indexOf(a.trackId); });

    var want = {};
    var missing = null;
    list.forEach(function (c, i) {
      var a = assetOf(c);
      var url = a ? assetUrl(a) : null;
      if (!url) { if (!missing) missing = { clip: c, asset: a }; return; }
      var key = poolKey(c);
      want[key] = 1;
      var isImg = (a.kind === 'image')
        || /\.(jpe?g|png|webp|gif|bmp)$/i.test(a.path || a.name || '');
      var el = vidPool[key];
      if (el && (el.tagName === 'IMG') !== isImg) {
        el._wrap.remove(); delete vidPool[key]; el = null;
      }
      if (!el) {
        var wrap = document.createElement('div');
        wrap.className = 'vid-box';
        el = document.createElement(isImg ? 'img' : 'video');
        if (!isImg) {
          el.playsInline = true;
          el.preload = 'auto';
        }
        el.addEventListener('error', function () {
          D.error((isImg ? '그림을 열 수 없습니다: ' : '영상을 재생할 수 없습니다: ')
            + c.name, 'preview');
        });
        wrap.appendChild(el);
        el._wrap = wrap;
        vidPool[key] = el;
        vidLayer.appendChild(wrap);
      }
      el._clipId = c.id;
      el._wrap.style.zIndex = String(i + 1);
      el._wrap.dataset.clipId = c.id;
      if (!isImg) el.loop = !!c.loop;
      placeFrame(el._wrap, el, c.frame, cropOf(c));
      el._wrap.style.opacity = c.opacity;
      if (el.dataset.url !== url) { el.dataset.url = url; el.src = url; }
      if (isImg) return;

      el.volume = D.clamp(c.volume === undefined ? 1 : c.volume, 0, 1);
      el.muted = !D.$('#chkPreviewAudio').checked || hasOwnAudioTrack(c) || !el.volume;

      var w = srcTime(c);
      if (Math.abs(el.currentTime - w) > 0.25 || !playing) {
        try { el.currentTime = w; } catch (e) {  }
      }
      if (playing && el.paused) el.play().catch(function () { });
      if (!playing && !el.paused) el.pause();
    });

    Object.keys(vidPool).forEach(function (k) {
      if (want[k]) return;
      vidPool[k].pause();
      (vidPool[k]._wrap || vidPool[k]).remove();
      delete vidPool[k];
    });

    curVideoClipId = (topVideoClip() || {}).id || null;

    if (!list.length) {
      stageEmpty.hidden = false;
      stageEmpty.textContent = '재생헤드 위치에 영상 클립이 없습니다';
    } else if (missing) {
      var a = missing.asset;
      var nl = String.fromCharCode(10);
      stageEmpty.hidden = false;
      stageEmpty.textContent = '원본 파일이 연결되지 않았습니다 (' + missing.clip.name + ')'
        + (a && a.path ? nl + a.path + nl
            + (D.Server && D.Server.online
                ? '서버가 이 경로를 못 읽습니다. 파일이 옮겨졌는지 확인하세요.'
                : '대시보드.cmd 로 열면 이 경로를 서버가 읽어 옵니다. '
                  + '또는 파일을 선택 패널에 끌어다 놓으세요.')
           : '');
    } else {
      stageEmpty.hidden = true;
    }
  }

  function syncAudio() {
    var want = {};
    if (D.$('#chkPreviewAudio').checked) {
      activeClips('audio').concat(activeClips('sfx')).forEach(function (c) {
        want[poolKey(c)] = c;
      });
    }
    Object.keys(audioPool).forEach(function (k) {
      if (!want[k]) { audioPool[k].pause(); }
    });
    Object.keys(want).forEach(function (k) {
      var c = want[k];
      var a = assetOf(c);
      var url = a ? assetUrl(a) : null;
      if (!url) return;
      var el = audioPool[k];
      if (!el) { el = new Audio(); audioPool[k] = el; }
      if (el.dataset.url !== url) { el.dataset.url = url; el.src = url; }
      el.volume = D.clamp(c.volume, 0, 1);
      el.loop = !!c.loop;
      var w = srcTime(c);
      if (Math.abs(el.currentTime - w) > 0.3) { try { el.currentTime = w; } catch (e) { } }
      if (playing && el.paused) el.play().catch(function () { });
      if (!playing && !el.paused) el.pause();
    });
  }

  function setLayout(lay) {
    D.state.layout = lay || null;
  }

  var EMPH_ABOVE_INK = 16 / 130;
  var EMPH_BELOW_INK = 84 / 130;

  var inkCache = Object.create(null);
  function inkGeom(font, weight, text) {
    var key = font + '|' + weight + '|' + text;
    if (inkCache[key]) return inkCache[key];
    var REF = 130, BASE = 200, W = 1400, H = 420;
    var cv = inkGeom.cv || (inkGeom.cv = document.createElement('canvas'));
    cv.width = W; cv.height = H;
    var g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    g.font = weight + ' ' + REF + 'px ' + font;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#fff';
    g.fillText((text || '가').split('\n')[0] || '가', 10, BASE);
    var d = g.getImageData(0, 0, W, H).data;
    var top = null;
    for (var y = 0; y < H && top === null; y++) {
      for (var x = 0; x < W; x++) {
        if (d[(y * W + x) * 4 + 3] > 40) { top = y; break; }
      }
    }
    var m = g.measureText('가');
    var lh = REF * 1.25;
    var asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
    var r = {
      baseline: (asc && desc) ? ((lh - (asc + desc)) / 2 + asc) / REF : 1.21,
      inkAsc: top === null ? 0.76 : (BASE - top) / REF
    };
    inkCache[key] = r;
    return r;
  }

  function renderSubs() {
    subLayer.innerHTML = '';
    var h = stage.clientHeight || 1;
    var lay = D.state.layout || {};
    var ch = (lay.canvas && lay.canvas[1]) || 1920;
    var k = h / ch;

    activeClips('caption').forEach(function (c) {
      var st = c.style || D.TL.captionStyle;
      var isEmph = !!st.emphasis;
      var line = D.el('div', { class: 'sub-line' });
      line.style.top = st.posY + '%';
      line.style.transform = 'translate('
        + ((st.posX === undefined ? 50 : st.posX) - 50) + '%, -50%)';
      line.style.alignItems = st.align === 'left' ? 'flex-start' : (st.align === 'right' ? 'flex-end' : 'center');

      if (c.speaker && st.showSpeaker) {
        line.appendChild(D.el('span', { class: 'sub-speaker', text: c.speaker }));
      }

      var tx = D.el('div', { class: 'sub-text', text: c.text || '' });
      tx.style.fontFamily = st.font;
      tx.style.fontSize = (st.size / 100 * h * D.Fonts.ratio(st.font)) + 'px';
      tx.style.color = st.color;
      tx.style.fontWeight = st.bold ? '800' : '500';
      tx.style.fontStyle = st.italic ? 'italic' : 'normal';
      tx.style.textAlign = st.align;

      var ow = isEmph ? (st.emphOutlineWidth === undefined ? 7 : st.emphOutlineWidth)
                      : (st.outlineWidth === undefined ? 3 : st.outlineWidth);
      var so = isEmph ? (st.emphShadowOff === undefined ? 6 : st.emphShadowOff)
                      : (st.shadowOff === undefined ? 7 : st.shadowOff);
      var stroke = isEmph ? (st.emphOutline || '#1c2c38') : st.outline;
      var sc = isEmph ? (st.emphShadow || '#dafd73') : st.shadow;
      var shadowCss = (sc && so > 0)
        ? 'drop-shadow(' + (so * k) + 'px ' + (so * k) + 'px 0 ' + sc + ')' : '';

      if (!isEmph) {
        if (ow > 0 && stroke) {
          tx.style.webkitTextStrokeWidth = (ow * 2 * k) + 'px';
          tx.style.webkitTextStrokeColor = stroke;
          tx.style.paintOrder = 'stroke fill';
        }
        if (shadowCss) tx.style.filter = shadowCss;
      } else {

        tx.classList.add('is-emph');
        var txt = c.text || '';
        var back = D.el('span', { class: 'emph-l emph-back', text: txt });
        var fill = D.el('span', { class: 'emph-l emph-fill', text: txt });

        back.style.color = stroke;
        if (ow > 0 && stroke) {
          back.style.webkitTextStrokeWidth = (ow * 2 * k) + 'px';
          back.style.webkitTextStrokeColor = stroke;
          back.style.paintOrder = 'stroke fill';
        }
        if (shadowCss) back.style.filter = shadowCss;

        var fs = parseFloat(tx.style.fontSize);
        var lh = fs * 1.25;
        var geo = inkGeom(st.font, tx.style.fontWeight, txt);
        var canvasFs = fs / (D.Fonts.ratio(st.font) || 1);
        var inkTop = geo.baseline * fs - geo.inkAsc * fs;
        var p0 = (inkTop - EMPH_ABOVE_INK * canvasFs) / lh * 100;
        var p1 = (inkTop + EMPH_BELOW_INK * canvasFs) / lh * 100;
        var top = st.emphTop || '#fbd65a', bot = st.emphBottom || '#fb5d4b';
        fill.style.background = 'linear-gradient(180deg,'
          + top + ' 0,' + top + ' ' + p0.toFixed(1) + '%,'
          + bot + ' ' + p1.toFixed(1) + '%,'
          + top + ' ' + p1.toFixed(1) + '%,' + top + ' 100%)';
        fill.style.backgroundSize = '100% ' + lh + 'px';
        fill.style.backgroundRepeat = 'repeat-y';
        fill.style.webkitBackgroundClip = 'text';
        fill.style.backgroundClip = 'text';
        fill.style.color = 'transparent';

        tx.textContent = '';
        tx.appendChild(back);
        tx.appendChild(fill);
      }

      if (st.bg && st.bg !== 'transparent') {
        tx.style.background = st.bg;
        tx.style.padding = '2px 8px';
        tx.style.borderRadius = '4px';
      }
      line.appendChild(tx);
      line.dataset.clipId = c.id;
      subLayer.appendChild(line);
    });
  }

  var HANDLES = [
    ['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0],
    ['w', 0, 0.5], ['e', 1, 0.5],
    ['sw', 0, 1], ['s', 0.5, 1], ['se', 1, 1]
  ];

  function selectedClip() {
    var sel = D.TL.selected();
    return sel.length === 1 ? sel[0] : null;
  }

  function drawHandles() {
    if (!hitLayer) return;
    hitLayer.innerHTML = '';
    var c = selectedClip();
    if (!c) return;
    var cs = canvasSize(), cw = cs[0], ch = cs[1];

    if (c.kind === 'video') {
      var live = vidPool[poolKey(c)];
      if (!live || live._clipId !== c.id) return;
      var f = c.frame || { x: 0, y: 0, w: cw, h: ch };
      var box = D.el('div', { class: 'hit-box' });
      box.style.left = (f.x / cw * 100) + '%';
      box.style.top = (f.y / ch * 100) + '%';
      box.style.width = (f.w / cw * 100) + '%';
      box.style.height = (f.h / ch * 100) + '%';
      HANDLES.forEach(function (h) {
        var g = D.el('div', { class: 'hit-h hit-' + h[0] });
        g.style.left = (h[1] * 100) + '%';
        g.style.top = (h[2] * 100) + '%';
        g.dataset.dir = h[0];
        box.appendChild(g);
      });
      box.appendChild(D.el('div', {
        class: 'hit-tip',
        text: Math.round(f.w) + 'x' + Math.round(f.h) + '  @' + Math.round(f.x) + ',' + Math.round(f.y)
          + (c.crop ? '  크롭' : '')
      }));
      hitLayer.appendChild(box);
      bindDrag(box, c, 'video');
      return;
    }

    if (c.kind === 'caption') {
      var line = subLayer.querySelector('[data-clip-id="' + c.id + '"]');
      if (!line) return;
      var lb = line.getBoundingClientRect(), sb = stage.getBoundingClientRect();
      var box2 = D.el('div', { class: 'hit-box hit-cap' });
      box2.style.left = ((lb.left - sb.left) / sb.width * 100) + '%';
      box2.style.top = ((lb.top - sb.top) / sb.height * 100) + '%';
      box2.style.width = (lb.width / sb.width * 100) + '%';
      box2.style.height = (lb.height / sb.height * 100) + '%';
      var st = c.style || D.TL.captionStyle;
      box2.appendChild(D.el('div', {
        class: 'hit-tip',
        text: '가로 ' + Math.round(st.posX === undefined ? 50 : st.posX) + '%  세로 '
          + Math.round(st.posY) + '%  크기 ' + (Math.round(st.size * 10) / 10) + '%'
      }));
      hitLayer.appendChild(box2);
      bindDrag(box2, c, 'caption');
    }
  }

  function bindDrag(box, c, kind) {
    box.addEventListener('pointerdown', function (ev) {
      var dir = ev.target && ev.target.dataset ? ev.target.dataset.dir : null;
      ev.preventDefault();
      ev.stopPropagation();
      var sb = stage.getBoundingClientRect();
      var cs = canvasSize(), cw = cs[0], ch = cs[1];
      var x0 = ev.clientX, y0 = ev.clientY;
      var alt = ev.altKey;
      var f0 = c.frame ? { x: c.frame.x, y: c.frame.y, w: c.frame.w, h: c.frame.h }
                       : { x: 0, y: 0, w: cw, h: ch };
      var cr0 = c.crop ? { x: c.crop.x, y: c.crop.y, w: c.crop.w, h: c.crop.h }
                       : { x: 0, y: 0, w: 1, h: 1 };
      var st = c.style || D.TL.captionStyle;
      var p0 = { x: st.posX === undefined ? 50 : st.posX, y: st.posY };

      function move(e2) {
        var dx = (e2.clientX - x0) / sb.width;
        var dy = (e2.clientY - y0) / sb.height;

        if (kind === 'caption') {
          st.posX = D.round(D.clamp(p0.x + dx * 100, -20, 120), 2);
          st.posY = D.round(D.clamp(p0.y + dy * 100, 0, 100), 2);
          renderSubs();
          drawHandles();
          return;
        }

        if (alt) {
          var nx = cr0.x - dx * cr0.w, ny = cr0.y - dy * cr0.h;
          c.crop = {
            x: D.round(D.clamp(nx, 0, 1 - cr0.w), 4),
            y: D.round(D.clamp(ny, 0, 1 - cr0.h), 4),
            w: cr0.w, h: cr0.h
          };
          syncVideos();
          drawHandles();
          return;
        }

        var f = { x: f0.x, y: f0.y, w: f0.w, h: f0.h };
        var mx = dx * cw, my = dy * ch;
        if (!dir) { f.x = f0.x + mx; f.y = f0.y + my; }
        else {
          if (dir.indexOf('w') !== -1) { f.x = f0.x + mx; f.w = f0.w - mx; }
          if (dir.indexOf('e') !== -1) { f.w = f0.w + mx; }
          if (dir.indexOf('n') !== -1) { f.y = f0.y + my; f.h = f0.h - my; }
          if (dir.indexOf('s') !== -1) { f.h = f0.h + my; }
          if (e2.shiftKey && f0.w > 0) {
            var r = f0.h / f0.w;
            f.h = Math.max(8, f.w * r);
            if (dir.indexOf('n') !== -1) f.y = f0.y + f0.h - f.h;
          }
        }
        f.w = Math.max(8, Math.round(f.w));
        f.h = Math.max(8, Math.round(f.h));
        f.x = Math.round(f.x);
        f.y = Math.round(f.y);
        c.frame = f;
        syncVideos();
        drawHandles();
      }

      function up() {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        D.TL.changed();
        D.Inspector.render();
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function bindStagePick() {
    stage.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest && ev.target.closest('.hit-box')) return;
      var sb = stage.getBoundingClientRect();
      var line = Array.prototype.filter.call(subLayer.children, function (n) {
        var b = n.getBoundingClientRect();
        return ev.clientX >= b.left && ev.clientX <= b.right
          && ev.clientY >= b.top && ev.clientY <= b.bottom;
      })[0];
      if (line && line.dataset.clipId) { D.TL.select([line.dataset.clipId]); return; }
      var boxes = Array.prototype.slice.call(vidLayer.children).sort(function (a, b) {
        return (+b.style.zIndex || 0) - (+a.style.zIndex || 0);
      });
      for (var i = 0; i < boxes.length; i++) {
        var b2 = boxes[i].getBoundingClientRect();
        if (ev.clientX >= b2.left && ev.clientX <= b2.right
          && ev.clientY >= b2.top && ev.clientY <= b2.bottom) {
          D.TL.select([boxes[i].dataset.clipId]);
          return;
        }
      }
      void sb;
      D.TL.select([]);
    });
  }

  function syncRatio() {
    var cs = canvasSize();
    var want = cs[0] + '/' + cs[1];
    if (stage.dataset.ratio === want) return;
    stage.dataset.ratio = want;
    stage.style.aspectRatio = want;
    var sel = D.$('#previewRatio');
    if (!sel) return;
    var g = Math.abs(cs[0] / cs[1] - 9 / 16) < 0.01 ? '9/16'
      : Math.abs(cs[0] / cs[1] - 16 / 9) < 0.01 ? '16/9'
        : Math.abs(cs[0] / cs[1] - 1) < 0.01 ? '1/1' : '';
    if (g) sel.value = g;
  }

  function refreshPreview() {
    syncRatio();
    syncVideos();
    syncAudio();
    renderSubs();
    drawHandles();
  }

  function tick(ts) {
    if (!playing) return;
    var dt = lastTs ? (ts - lastTs) / 1000 : 0;
    lastTs = ts;
    var next = E.playhead + dt;
    var end = D.TL.contentEnd();
    if (next >= end) { D.TL.setPlayhead(end); pause(); return; }
    D.TL.setPlayhead(next, true);
    D.$$('[data-tc-now]').forEach(function (n) { n.textContent = D.fmtTime(E.playhead); });
    refreshPreview();
    rafId = requestAnimationFrame(tick);
  }

  function play() {
    if (playing) return;
    if (!E.clips.length) { D.warn('재생할 클립이 없습니다.', 'preview'); return; }
    if (E.playhead >= D.TL.contentEnd()) D.TL.setPlayhead(0);
    playing = true; lastTs = 0;
    setPlayIcon(true);
    refreshPreview();
    rafId = requestAnimationFrame(tick);
  }

  function pause() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(rafId);
    setPlayIcon(false);
    refreshPreview();
  }

  function setPlayIcon(on) {
    D.$$('[data-play]').forEach(function (b) {
      var u = b.querySelector('use');
      if (u) u.setAttribute('href', on ? '#i-pause' : '#i-play');
    });
  }

  function buildRenderJob() {
    var byId = {};
    E.assets.forEach(function (a) { byId[a.id] = a; });
    return {
      task: 'timeline.render',
      createdAt: new Date().toISOString(),
      project: {
        id: D.state.project.id, name: D.state.project.name,
        style: D.state.project.style || D.state.ai.styleName || ''
      },
      layout: D.state.layout,
      editNotes: D.state.editNotes || [],
      note: '편집 결과는 렌더링 시에만 실제로 적용된다. 편집 중에는 아무것도 굽지 않는다.',
      aiPolicy: D.state.ai.policy,
      subtitleLanguages: D.state.ai.langs,
      extraPrompt: D.state.ai.prompt || '',
      duration: D.round(D.TL.contentEnd(), 3),
      tracks: D.TL.tracks().map(function (t) {
        return { id: t.id, kind: t.kind, name: t.name, role: t.role || '', muted: t.muted, locked: t.locked };
      }),
      clips: E.clips.slice().sort(function (a, b) { return a.start - b.start; }).map(function (c) {
        var a = byId[c.assetId];
        var o = {
          id: c.id, track: c.trackId, kind: c.kind, name: c.name,
          start: D.round(c.start, 3), end: D.round(c.start + c.dur, 3), duration: D.round(c.dur, 3),
          sourceIn: D.round(c.offset, 3),
          source: a ? a.path : null,
          groupId: c.groupId || null
        };
        if (c.kind === 'caption') { o.speaker = c.speaker; o.text = c.text; o.style = c.style; }
        if (c.kind === 'audio' || c.kind === 'sfx') o.volume = c.volume;
        if (c.kind === 'video') {
          o.opacity = c.opacity;
          o.volume = c.volume;
          o.frame = c.frame || null;
          o.crop = c.crop || null;
          o.loop = !!c.loop;
        }
        return o;
      })
    };
  }

  var SCRIPTS = {
    ko: /[가-힣ᄀ-ᇿ]/g,
    ja: /[぀-ヿ]/g,
    zh: /[一-鿿]/g,
    en: /[A-Za-z]/g
  };
  var LANG_SHARE = 0.8;

  function langOf(text) {
    var t = String(text || '');
    var best = '', n = 0;
    Object.keys(SCRIPTS).forEach(function (k) {
      var m = t.match(SCRIPTS[k]);
      if (m && m.length > n) { n = m.length; best = k; }
    });
    return best;
  }

  function langReport() {
    var caps = E.clips.filter(function (c) { return c.kind === 'caption'; });
    var counts = {}, of = {}, typed = 0;
    caps.forEach(function (c) {
      var lg = langOf(c.text);
      of[c.id] = lg;
      if (lg) { counts[lg] = (counts[lg] || 0) + 1; typed += 1; }
    });
    var main = '', top = 0;
    Object.keys(counts).forEach(function (k) {
      if (counts[k] > top) { top = counts[k]; main = k; }
    });
    return {
      caps: caps, of: of, counts: counts, typed: typed,
      main: main, share: typed ? top / typed : 0
    };
  }

  var TRANS = { dir: null, langs: {} };
  var transBusy = false;

  function refreshTranslations() {
    var dir = D.state.render.dir;
    if (!D.Server.online || !dir) {
      TRANS = { dir: dir, langs: {} };
      return Promise.resolve(false);
    }
    if (transBusy) return Promise.resolve(false);
    transBusy = true;
    return fetch('/api/translations?dir=' + encodeURIComponent(dir))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        TRANS = { dir: dir, langs: (d.ok && d.langs) || {} };
        return true;
      })
      .catch(function () { TRANS = { dir: dir, langs: {} }; return true; })
      .then(function (v) { transBusy = false; return v; });
  }

  function translationFits(lang, caps) {
    var t = TRANS.langs[lang];
    if (!t || !t.rows || t.rows.length !== caps.length || !caps.length) return false;
    var mine = caps.slice().sort(function (a, b) { return a.start - b.start; });
    return mine.every(function (c, i) {
      var r = t.rows[i];
      if (!r.src || r.src !== String(c.text || '').trim()) return false;
      return Math.abs(r.start - c.start) < 0.02
        && Math.abs(r.end - (c.start + c.dur)) < 0.02;
    });
  }

  function renderPlan() {
    var rep = langReport();
    var langs = (D.state.ai.langs || []).filter(function (x) { return x; });
    if (!langs.length) langs = [D.state.render.base || rep.main || 'ko'];
    var direct = [], viaAI = [];
    var trusted = rep.share >= LANG_SHARE;
    langs.forEach(function (lg) {
      var fix = trusted
        ? rep.caps.filter(function (c) { return rep.of[c.id] && rep.of[c.id] !== lg; })
        : rep.caps.slice();
      if (!fix.length) direct.push({ lang: lg, fix: [] });
      else if (translationFits(lg, rep.caps)) direct.push({ lang: lg, fix: [], reused: true });
      else viaAI.push({ lang: lg, fix: fix });
    });
    return { report: rep, langs: langs, direct: direct, viaAI: viaAI, trusted: trusted };
  }

  function renderPrompt(job, langs, fix) {
    langs = langs || job.subtitleLanguages || [];
    if (fix && fix.length) {
      return [
        '# 자막 번역 요청 (' + langs.join(', ') + ')',
        '',
        '컷과 영상은 대시보드가 이미 굽고 있다. 타임라인은 건드리지 마라.',
        '아래 자막만 ' + langs.join(', ') + '로 옮기면 된다.',
        '',
        '- 옮길 자막: ' + fix.length + '장 (첨부 JSON의 captionsToTranslate)',
        '- 시각(start · end)과 화자는 그대로 둔다. 글자만 바꾼다',
        '- 자막 규칙: 마침표 금지, 폭은 글자 수가 아니라 픽셀로 잰다',
        '- 화자 "제목"은 화면 위에 늘 떠 있는 상단 캡션이다. 이것도 옮긴다',
        '- 뜻이 아니라 느낌을 옮긴다. 한 나라에서만 통하는 말은 같은 감정을',
        '  부르는 그 나라 말로 바꾼다 - 직역하면 뜻은 맞고 웃음이 사라진다',
        '  (스타일 JSON의 localization 참고)',
        '',
        job.extraPrompt ? '## 추가 지시\n' + job.extraPrompt + '\n' : '',
        '## 다음',
        '옮긴 자막을 <프로젝트>_' + (langs[0] || 'xx') + '_subtitles.csv 로 저장하고',
        'apply_captions_' + (langs[0] || 'xx') + '.py 를 돌리면 끝난다.',
        '',
        'CSV 칸은 start, end, speaker, text, src 다. src 에는 옮기기 전의',
        '원문을 그대로 적는다 - 다음 번에 대시보드가 이 번역을 다시 쓸 수',
        '있는지 이걸로 가린다. 빠지면 자막이 그대로여도 매번 다시 옮기게 된다.'
      ].join('\n');
    }
    return [
      '# 타임라인 렌더 요청',
      '',
      '대시보드에서 확정한 타임라인을 실제로 렌더링해줘. 편집 중에는 아무것도 굽지 않았고, 이 요청이 첫 실제 적용이다.',
      '',
      '- 전체 길이: ' + D.fmtTime(job.duration),
      '- 트랙 ' + job.tracks.length + '개 / 클립 ' + job.clips.length + '개',
      '- 자막 언어: ' + (langs.length ? langs.join(', ') + ' (언어 수만큼 결과 영상 생성, 영상 · 오디오 동일)' : '원본 1종'),
      '- AI 호출 정책: ' + job.aiPolicy + ' (결정적으로 처리 가능한 구간은 스크립트로, 모델은 필요한 지점에서만)',
      '',
      job.extraPrompt ? '## 추가 지시\n' + job.extraPrompt + '\n' : '',
      '## 작업 정의',
      '첨부한 timeline_render.json의 clips를 그대로 사용한다. start / end / sourceIn은 초 단위이며,',
      'groupId가 같은 영상 · 오디오 클립은 동일 타임스탬프로 묶여 있다.'
    ].join('\n');
  }

  function handoff(job, langs, fix) {
    var payload = {
      task: "timeline.render",
      duration: job.duration,
      subtitleLanguages: langs,
      clips: job.clips,
      tracks: D.TL.tracks(),
      assets: E.assets.map(function (x) {
        return { id: x.id, kind: x.kind, name: x.name, path: x.path, duration: x.duration };
      }),
      extraPrompt: D.state.ai.prompt || ""
    };
    if (fix) payload.captionsToTranslate = fix;
    D.Server.submit((D.state.project.name || '타임라인') + ' 렌더',
      renderPrompt(job, langs, fix), payload);
  }

  var RND = { id: null, timer: null, rec: null };

  function markBusy(on, pct) {
    var b = D.$('#btnRender');
    if (!b) return;
    b.classList.toggle('is-busy', !!on);
    b.disabled = !!on;
    b.title = on ? '굽는 중 · ' + (pct || 0) + '%' : '렌더링';
  }

  function renderTick() {
    if (!RND.id) return;
    D.Server.renderStatus(RND.id).then(function (r) {
      RND.rec = r.render;
      markBusy(RND.rec.state === 'running', RND.rec.percent);
      D.emit('render:tick', RND.rec);
      if (RND.rec.state === 'running') return;
      clearInterval(RND.timer);
      RND.timer = null;
      if (RND.rec.state === 'error') {
        D.error('렌더 실패: ' + RND.rec.error, 'render');
        D.toast('렌더 실패 - ' + RND.rec.error);
      } else {
        var secs = Math.round((RND.rec.endedAt - RND.rec.startedAt));
        D.info('렌더 완료 (' + secs + '초)', 'render');
        D.toast('렌더 완료 - ' + secs + '초');
      }
      refreshTranslations().then(function () { D.emit('render:tick', RND.rec); });
    }).catch(function (e) {
      clearInterval(RND.timer);
      RND.timer = null;
      markBusy(false);
      D.error('렌더 진행을 읽지 못했습니다: ' + e.message, 'render');
    });
  }

  function startServerRender(langs) {
    var cfg = D.state.render;
    return D.Server.startRender({
      project: D.state.project.id,
      dir: cfg.dir,
      out: cfg.out || '',
      langs: langs,
      base: cfg.base || 'ko'
    }).then(function (r) {
      RND.id = r.id;
      RND.rec = {
        id: r.id, state: 'running', step: 0, steps: r.steps, log: [], error: null,
        percent: 0, elapsed: 0, stepElapsed: 0, eta: null, estimated: false, skipped: []
      };
      D.info('렌더 시작: ' + langs.join(', ') + ' (' + r.steps.length + '단계)', 'render');
      markBusy(true);
      D.emit('render:tick', RND.rec);
      if (RND.timer) clearInterval(RND.timer);
      RND.timer = setInterval(renderTick, 1000);
    }).catch(function (e) {
      D.error('렌더를 시작하지 못했습니다: ' + e.message, 'render');
      markBusy(false);
      D.emit('render:tick', null);
      throw e;
    });
  }

  function doRender() {
    if (!E.clips.length) { D.error('렌더할 클립이 없습니다.', 'render'); return; }
    if (RND.timer) { D.warn('이미 굽고 있습니다.', 'render'); return; }
    var job = buildRenderJob();
    var problems = 0;
    E.clips.forEach(function (c) {
      if (c.kind !== 'caption' && !c.assetId) { D.warn('소스가 없는 클립: ' + c.name, 'render'); problems += 1; }
      if (c.kind === 'caption' && !String(c.text || '').trim()) { D.warn('빈 자막 클립: ' + D.fmtTime(c.start), 'render'); problems += 1; }
    });
    if (problems) D.warn('확인이 필요한 항목 ' + problems + '건이 있습니다.', 'render');

    var plan = renderPlan();
    if (!plan.trusted) {
      D.warn('자막이 한 언어로 모이지 않습니다(가장 많은 말이 '
        + Math.round(plan.report.share * 100) + '%). 어느 쪽이 원본인지 정할 수 없어 '
        + '자막을 통째로 클로드에게 넘깁니다.', 'render');
    }

    if (!D.Server.online) {
      D.warn('로컬 서버가 없어 직접 굽지 못합니다. 작업으로 넘깁니다.', 'render');
      handoff(job, plan.langs, null);
      return;
    }
    if (!D.state.render.dir) {
      D.error('렌더링 설정에서 파이프라인 폴더를 먼저 정하세요 (인스펙터, 선택 없음).', 'render');
      D.TL.select([]);
      return;
    }

    plan.viaAI.forEach(function (v) {
      D.info('자막 ' + v.fix.length + '장이 ' + v.lang + '가 아닙니다. 그것만 클로드로 넘깁니다.', 'render');
      handoff(job, [v.lang], v.fix.map(function (c) {
        return { id: c.id, start: D.round(c.start, 3), end: D.round(c.start + c.dur, 3),
                 speaker: c.speaker, text: c.text, lang: plan.report.of[c.id] || '?' };
      }));
    });

    if (!plan.direct.length) {
      D.warn('바로 구울 언어가 없습니다. 번역이 끝나면 다시 누르세요.', 'render');
      return;
    }
    plan.direct.forEach(function (d) {
      if (d.reused) D.info(d.lang + ': 이미 옮겨 둔 자막이 지금 컷과 맞습니다. 그대로 굽습니다.', 'render');
    });
    D.info('클립 ' + job.clips.length + '개 · 길이 ' + D.fmtTime(job.duration)
      + ' · 바로 굽는 언어 ' + plan.direct.map(function (d) { return d.lang; }).join(', '), 'render');
    startServerRender(plan.direct.map(function (d) { return d.lang; }));
  }

  function bindLaneDrops() {
    var lanes = D.$('#tlLanes');

    lanes.addEventListener('dragover', function (ev) {
      if (Array.prototype.indexOf.call(ev.dataTransfer.types, 'text/x-asset-id') === -1) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
      var lane = ev.target.closest('.tl-lane');
      D.$$('.tl-lane', lanes).forEach(function (l) { l.classList.toggle('is-drop', l === lane); });
    });
    lanes.addEventListener('dragleave', function () {
      D.$$('.tl-lane', lanes).forEach(function (l) { l.classList.remove('is-drop'); });
    });
    lanes.addEventListener('drop', function (ev) {
      var id = ev.dataTransfer.getData('text/x-asset-id');
      D.$$('.tl-lane', lanes).forEach(function (l) { l.classList.remove('is-drop'); });
      if (!id) return;
      ev.preventDefault();
      var lane = ev.target.closest('.tl-lane');
      var a = E.assets.filter(function (x) { return x.id === id; })[0];
      if (!a) return;
      placeAsset(a, lane ? lane.dataset.id : null, D.TL.timeAt(ev.clientX));
    });

    D.dropTarget(lanes, function (nodes, ev) {
      var lane = ev.target.closest ? ev.target.closest('.tl-lane') : null;
      var at = D.TL.timeAt(ev.clientX);
      addNodes(nodes).then(function (added) {
        added.forEach(function (a, i) {
          placeAsset(a, lane ? lane.dataset.id : null, at + i * 0.001);
        });
      });
    }, 'is-drop');
  }

  D.Editor = {
    mount: function () {
      stage = D.$('#stage');
      vidLayer = D.$('#vidLayer');
      hitLayer = D.$('#hitLayer');
      stageEmpty = D.$('#stageEmpty');
      subLayer = D.$('#subLayer');

      var dz = D.$('.dropzone[data-dz="bin"]');
      D.DropZone.init(dz, {
        multiple: true,
        onChange: function (nodes, added) { addNodes(added); dz._nodes = []; D.DropZone.render(dz); }
      });

      D.$('#btnBinClear').addEventListener('click', function () {
        E.assets.forEach(function (a) { if (a._url) URL.revokeObjectURL(a._url); });
        E.assets = [];
        renderBin();
        D.warn('선택 목록을 비웠습니다.', 'asset');
        D.touch();
      });

      D.$$('[data-play]').forEach(function (b) {
        b.addEventListener('click', function () { playing ? pause() : play(); });
      });
      D.$('#chkPreviewAudio').addEventListener('change', function (e) {
        var lbl = D.$('#lblPreviewAudio');
        if (lbl) lbl.classList.toggle('is-on', e.target.checked);
        refreshPreview();
      });
      D.$('#previewRatio').addEventListener('change', function (e) {
        stage.dataset.ratio = e.target.value;
        stage.style.aspectRatio = e.target.value;
        renderSubs();
      });

      D.$('#btnCut').addEventListener('click', function () { D.TL.splitAt(E.playhead); });
      D.$('#btnDel').addEventListener('click', function () { D.TL.deleteSelected(); });
      D.$('#btnCap').addEventListener('click', addCaptionAtPlayhead);
      D.$('#btnDup').addEventListener('click', duplicateSelected);
      D.$('#btnRender').addEventListener('click', doRender);
      var menu = D.$('#menuAddTrack');
      D.$('#btnAddTrack').addEventListener('click', function (e) {
        e.stopPropagation();
        menu.hidden = !menu.hidden;
      });
      document.addEventListener('click', function () { menu.hidden = true; });
      D.$$('li', menu).forEach(function (li) {
        li.addEventListener('click', function () { D.TL.addTrack(li.dataset.kind); menu.hidden = true; });
      });

      var sync = D.$('#btnSync');
      sync.addEventListener('click', function () {
        E.sync = !E.sync;
        sync.classList.toggle('is-on', E.sync);
        D.touch();
      });
      var snapBtn = D.$('#btnSnap');
      snapBtn.addEventListener('click', function () {
        E.snap = !E.snap;
        snapBtn.classList.toggle('is-on', E.snap);
        D.touch();
      });

      var zoom = D.$('#zoom');
      zoom.value = E.pxPerSec;
      zoom.addEventListener('input', function () { D.TL.setZoom(parseFloat(zoom.value)); });

      bindLaneDrops();

      bindStagePick();
      D.on('selection:changed', drawHandles);
      D.on('playhead', refreshPreview);
      D.on('timeline:changed', function () { refreshPreview(); D.$('#tcTotal').textContent = D.fmtTime(D.TL.contentEnd()); });
      D.on('preview:refresh', refreshPreview);

      D.on('server:online', function () {
        renderBin();
        refreshPreview();
        refreshTranslations().then(function () { D.Inspector.render(); });
      });
      D.on('fonts:loaded', function () { renderSubs(); drawHandles(); });
      D.Fonts.load();

      renderBin();
      refreshPreview();
    },
    addNodes: addNodes,
    renderBin: renderBin,
    refreshPreview: refreshPreview,
    setLayout: setLayout,
    drawHandles: drawHandles,
    addCaption: addCaptionAtPlayhead,
    duplicate: duplicateSelected,
    copy: copySelected,
    paste: pasteAtPlayhead,
    play: play,
    pause: pause,
    isPlaying: function () { return playing; },
    toggle: function () { playing ? pause() : play(); },
    importCsvText: importCsvText,
    buildRenderJob: buildRenderJob,
    doRender: doRender,
    renderPlan: renderPlan,
    refreshTranslations: refreshTranslations,
    renderRec: function () { return RND.rec; }
  };

})(window.D);
