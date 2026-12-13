(function (D) {
  'use strict';

  var E = D.state.editor;
  var LANE_H = 55;
  var SNAP_PX = 8;
  var DRAG_MIN = 3;
  var EDGE_PX = 44;
  var FRAME = 1 / 60;

  var elHeads, elLanes, elRuler, elInner, elScroll, elPlayhead, snapLine, markBand, marquee;

  function track(id) { return E.tracks.filter(function (t) { return t.id === id; })[0]; }
  function clip(id) { return E.clips.filter(function (c) { return c.id === id; })[0]; }
  function clipsOf(tid) { return E.clips.filter(function (c) { return c.trackId === tid; }); }
  function selected() { return E.selection.map(clip).filter(Boolean); }

  function contentEnd() {
    return E.clips.reduce(function (m, c) { return Math.max(m, c.start + c.dur); }, 0);
  }
  function duration() {
    E.duration = Math.max(30, contentEnd() + 5);
    return E.duration;
  }

  function pps() { return E.pxPerSec; }
  function xOf(t) { return t * pps(); }
  function tOf(clientX) {
    var r = elLanes.getBoundingClientRect();
    return Math.max(0, (clientX - r.left) / pps());
  }

  function num(v, dflt) {
    if (typeof v === 'string') v = parseFloat(v);
    return (typeof v === 'number' && isFinite(v)) ? v : dflt;
  }

  function heal() {
    E.clips.forEach(function (c) {
      c.start = Math.max(0, num(c.start, 0));
      c.dur = Math.max(0.1, num(c.dur, 1));
      c.offset = Math.max(0, num(c.offset, 0));
      if (c.style && c.style.emphOutline === '#382c1c') c.style.emphOutline = '#1c2c38';
    });
  }

  function snapPoints(exclude) {
    var pts = [0, E.playhead];
    E.clips.forEach(function (c) {
      if (exclude && exclude.indexOf(c.id) !== -1) return;
      pts.push(c.start, c.start + c.dur);
    });
    return pts;
  }
  function snap(t, exclude) {
    if (!E.snap) return { t: t, hit: null };
    var tol = SNAP_PX / pps();
    var best = null, bd = tol;
    snapPoints(exclude).forEach(function (p) {
      var d = Math.abs(p - t);
      if (d < bd) { bd = d; best = p; }
    });
    return best === null ? { t: t, hit: null } : { t: best, hit: best };
  }
  function showSnap(t) {
    if (!snapLine) return;
    if (t === null || t === undefined) { snapLine.classList.remove('on'); return; }
    snapLine.style.left = xOf(t) + 'px';
    snapLine.classList.add('on');
  }

  function nextName(kind) {
    var n = E.tracks.filter(function (t) { return t.kind === kind; }).length + 1;
    return { video: '영상', audio: '오디오', caption: '자막', sfx: '효과음' }[kind] + ' ' + n;
  }

  function addTrack(kind, name, quiet) {
    var t = { id: D.uid('trk'), kind: kind, name: name || nextName(kind), muted: false, locked: false };
    if (kind === 'caption' || kind === 'video') E.tracks.unshift(t);
    else E.tracks.push(t);
    if (!quiet) D.info('트랙 추가: ' + t.name, 'edit');
    render();
    D.touch();
    return t;
  }

  function removeTrack(id) {
    var t = track(id);
    if (!t) return;
    var n = clipsOf(id).length;
    E.clips = E.clips.filter(function (c) { return c.trackId !== id; });
    E.tracks = E.tracks.filter(function (x) { return x.id !== id; });
    E.selection = E.selection.filter(function (cid) { return clip(cid); });
    D.warn('트랙 삭제: ' + t.name + (n ? ' (클립 ' + n + '개 함께 삭제)' : ''), 'edit');
    render();
    changed();
  }

  var CAPTION_STYLE = {
    font: '"CookieRunOTF Black", "CookieRun Black", Pretendard, Malgun Gothic, sans-serif',
    size: 6.8,
    color: '#ffffff',
    outline: '#181a20',
    outlineWidth: 3,
    shadow: '#17fff8',
    shadowOff: 7,
    showSpeaker: false,
    posX: 50,
    bg: 'transparent',
    posY: 82,
    bold: true,
    italic: false,
    align: 'center',
    emphasis: false,
    emphTop: '#fbd65a',
    emphBottom: '#fb5d4b',
    emphOutline: '#1c2c38',
    emphOutlineWidth: 7,
    emphShadow: '#dafd73',
    emphShadowOff: 6
  };

  function addClip(c) {
    var t = track(c.trackId);
    if (!t) { D.error('클립을 추가할 트랙이 없습니다.', 'edit'); return null; }
    var nc = {
      id: D.uid('clip'),
      trackId: c.trackId,
      kind: t.kind,
      name: c.name || '클립',
      assetId: c.assetId || null,
      groupId: c.groupId || null,
      start: Math.max(0, c.start || 0),
      dur: Math.max(0.1, c.dur || 3),
      offset: c.offset || 0,
      srcDur: c.srcDur || null,
      volume: c.volume === undefined ? 1 : c.volume,
      opacity: c.opacity === undefined ? 1 : c.opacity,
      frame: c.frame || null,
      crop: c.crop || null,
      loop: !!c.loop,
      speaker: c.speaker || '',
      text: c.text || '',
      style: t.kind === 'caption' ? Object.assign({}, CAPTION_STYLE, c.style || {}) : (c.style || null)
    };
    E.clips.push(nc);
    return nc;
  }

  function removeClips(ids) {
    E.clips = E.clips.filter(function (c) { return ids.indexOf(c.id) === -1; });
    E.selection = E.selection.filter(function (id) { return ids.indexOf(id) === -1; });
  }

  function groupPeers(c) {
    if (!E.sync || !c.groupId) return [c];
    return E.clips.filter(function (x) { return x.groupId === c.groupId; });
  }

  function moveSet(base) {
    var set = {};
    base.forEach(function (c) {
      groupPeers(c).forEach(function (p) { set[p.id] = p; });
    });
    return Object.keys(set).map(function (k) { return set[k]; });
  }

  function splitAt(t, onlySelected) {
    var targets = (onlySelected && selected().length ? moveSet(selected()) : E.clips)
      .filter(function (c) {
        var tr = track(c.trackId);
        return tr && !tr.locked && c.start < t - 0.001 && c.start + c.dur > t + 0.001;
      });
    if (!targets.length) { D.warn('재생헤드 ' + D.fmtTime(t) + ' 위치에 자를 클립이 없습니다.', 'cut'); return; }

    var gmap = {};
    var newIds = [];
    targets.forEach(function (c) {
      var rightDur = (c.start + c.dur) - t;
      var gid = null;
      if (c.groupId) {
        if (!gmap[c.groupId]) gmap[c.groupId] = D.uid('grp');
        gid = gmap[c.groupId];
      }
      var nc = addClip({
        trackId: c.trackId, name: c.name, assetId: c.assetId, groupId: gid,
        start: t, dur: rightDur, offset: c.offset + (t - c.start), srcDur: c.srcDur,
        volume: c.volume, opacity: c.opacity,
        frame: c.frame ? Object.assign({}, c.frame) : null,
        crop: c.crop ? Object.assign({}, c.crop) : null,
        loop: c.loop,
        speaker: c.speaker, text: c.text,
        style: c.style ? Object.assign({}, c.style) : null
      });
      c.dur = t - c.start;
      newIds.push(nc.id);
    });
    var trs = {};
    targets.forEach(function (c) { trs[c.trackId] = 1; });
    D.info('컷: ' + D.fmtTime(t) + ' 에서 클립 ' + targets.length + '개 분할 (트랙 '
      + Object.keys(trs).length + '개)', 'cut');
    E.selection = newIds;
    render();
    changed();
  }

  function deleteSelected() {
    E.markIn = null; E.markOut = null;
    var sel = selected();
    if (!sel.length) { D.warn('삭제할 클립이 선택되지 않았습니다.', 'edit'); return; }
    var ids = moveSet(sel).map(function (c) { return c.id; });
    D.warn('클립 삭제 ' + ids.length + '개', 'edit');
    removeClips(ids);
    render();
    changed();
  }

  function setMark(which, t) {
    t = D.round(D.clamp(t, 0, duration()), 3);
    splitAt(t);
    E[which] = t;
    if (E.markIn !== null && E.markOut !== null && E.markOut <= E.markIn) {
      E[which === 'markIn' ? 'markOut' : 'markIn'] = null;
    }
    paintMarks();
    if (E.markIn !== null && E.markOut !== null) {
      var inside = E.clips.filter(function (c) {
        var tr = track(c.trackId);
        return tr && !tr.locked
          && c.start >= E.markIn - 0.002 && c.start + c.dur <= E.markOut + 0.002;
      });
      select(inside.map(function (c) { return c.id; }));
      D.info('구간 ' + D.fmtTime(E.markIn) + ' ~ ' + D.fmtTime(E.markOut)
        + ' (' + D.fmtDur(E.markOut - E.markIn) + ') 클립 ' + inside.length
        + '개 선택 - Delete 로 지웁니다', 'cut');
    } else {
      D.info((which === 'markIn' ? '컷 시작(i)' : '컷 끝(o)') + ': ' + D.fmtTime(t), 'cut');
    }
    changed();
  }

  function clearMarks() {
    E.markIn = null; E.markOut = null;
    paintMarks();
    D.info('구간 표시를 지웠습니다.', 'cut');
  }

  function paintMarks() {
    if (!elInner) return;
    if (!markBand) {
      markBand = D.el('div', { class: 'markband' });
      elInner.appendChild(markBand);
    }
    elInner.appendChild(markBand);
    var a = E.markIn, b = E.markOut;
    if (a === null && b === null) { markBand.style.display = 'none'; return; }
    markBand.style.display = 'block';
    markBand.className = 'markband'
      + (a === null ? ' no-in' : '') + (b === null ? ' no-out' : '');
    var x0 = xOf(a === null ? 0 : a);
    var x1 = xOf(b === null ? (a === null ? 0 : a) : b);
    markBand.style.left = x0 + 'px';
    markBand.style.width = Math.max(0, x1 - x0) + 'px';
  }

  function select(ids, additive) {
    if (!Array.isArray(ids)) ids = ids ? [ids] : [];
    E.selection = additive ? E.selection.concat(ids.filter(function (i) { return E.selection.indexOf(i) === -1; })) : ids;
    paintSelection();
    D.emit('selection:changed', E.selection);
  }

  function paintSelection() {
    D.$$('.clip', elLanes).forEach(function (n) {
      n.classList.toggle('is-sel', E.selection.indexOf(n.dataset.id) !== -1);
    });
    D.$$('.tl-head-row', elHeads).forEach(function (n) {
      var has = selected().some(function (c) { return c.trackId === n.dataset.id; });
      n.classList.toggle('is-sel', has);
    });
  }

  var FOLLOW_AT = 0.2;

  function followPlayhead() {
    if (!elScroll) return;
    var view = elScroll.clientWidth;
    var max = elScroll.scrollWidth - view;
    if (max <= 0 || view <= 0) return;
    var x = xOf(E.playhead);
    var left = elScroll.scrollLeft;
    if (x >= left + 2 && x <= left + view - 24) return;
    elScroll.scrollLeft = D.clamp(x - view * FOLLOW_AT, 0, max);
  }

  function setPlayhead(t, quiet, noFollow) {
    E.playhead = D.clamp(t, 0, duration());
    if (elPlayhead) elPlayhead.style.left = xOf(E.playhead) + 'px';
    D.$$('[data-tc-now]').forEach(function (n) { n.textContent = D.fmtTime(E.playhead); });
    if (!noFollow) followPlayhead();
    if (!quiet) D.emit('playhead', E.playhead);
  }

  function renderRuler() {
    var pxs = pps(), dur = duration();
    var steps = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    var step = steps.filter(function (s) { return s * pxs >= 64; })[0] || 900;
    elRuler.innerHTML = '';
    var frag = document.createDocumentFragment();
    for (var t = 0; t <= dur + step; t += step) {
      var tick = D.el('div', { class: 'tl-tick major' });
      tick.style.left = xOf(t) + 'px';
      tick.appendChild(D.el('span', { text: step >= 1 ? D.fmtTime(t).replace(/\.\d+$/, '') : t.toFixed(1) + 's' }));
      frag.appendChild(tick);
    }
    elRuler.appendChild(frag);
    elRuler.style.width = xOf(dur + step) + 'px';
  }

  function headRow(t) {
    var row = D.el('div', { class: 'tl-head-row k-' + t.kind, 'data-id': t.id });
    row.appendChild(D.icon(D.KIND_ICON[t.kind]));
    var name = D.el('span', { class: 'tname', text: t.name, title: t.name });
    name.addEventListener('dblclick', function () {
      var v = prompt('트랙 이름', t.name);
      if (v !== null) { t.name = v.trim() || t.name; render(); D.touch(); }
    });
    row.appendChild(name);

    var btns = D.el('div', { class: 'tbtns' });
    var mute = D.el('button', { class: 'tb' + (t.muted ? ' is-on' : ''), title: t.kind === 'video' ? '숨김' : '음소거' });
    mute.appendChild(D.icon(t.kind === 'video' || t.kind === 'caption' ? 'eye' : (t.muted ? 'mute' : 'audio')));
    mute.addEventListener('click', function () {
      t.muted = !t.muted;
      D.info('트랙 ' + t.name + ' ' + (t.muted ? '끔' : '켬'), 'edit');
      render(); changed();
    });
    var lock = D.el('button', { class: 'tb' + (t.locked ? ' is-on' : ''), title: '잠금' });
    lock.appendChild(D.icon('lock'));
    lock.addEventListener('click', function () {
      t.locked = !t.locked;
      D.info('트랙 ' + t.name + ' ' + (t.locked ? '잠금' : '잠금 해제'), 'edit');
      render(); D.touch();
    });
    var rm = D.el('button', { class: 'tb rm', title: '트랙 삭제' });
    rm.appendChild(D.icon('trash'));
    rm.addEventListener('click', function () { removeTrack(t.id); });
    btns.appendChild(mute); btns.appendChild(lock); btns.appendChild(rm);
    row.appendChild(btns);
    return row;
  }

  function clipEl(c) {
    var n = D.el('div', { class: 'clip k-' + c.kind + (c.groupId ? ' is-grouped' : ''), 'data-id': c.id });
    n.style.left = xOf(c.start) + 'px';
    n.style.width = Math.max(6, xOf(c.dur)) + 'px';
    n.appendChild(D.el('div', { class: 'clip-label', text: c.kind === 'caption' ? (c.speaker ? c.speaker + ' · ' : '') + (c.text || '(빈 자막)') : c.name }));
    n.appendChild(D.el('div', { class: 'clip-sub', text: D.fmtDur(c.dur) + (c.kind === 'caption' ? '' : '  ' + D.fmtTime(c.start)) }));
    if (c.kind === 'audio' || c.kind === 'sfx') n.appendChild(D.el('div', { class: 'clip-wave' }));
    n.appendChild(D.el('div', { class: 'grip l' }));
    n.appendChild(D.el('div', { class: 'grip r' }));
    return n;
  }

  function render() {
    if (!elLanes) return;
    heal();
    var dur = duration();
    var w = Math.max(xOf(dur) + 200, elScroll ? elScroll.clientWidth : 800);

    elHeads.innerHTML = '';
    elHeads.appendChild(D.el('div', { class: 'tl-heads-pad' }));
    elLanes.innerHTML = '';

    var body = D.$('#tlBody');
    if (body && elScroll) {
      var avail = elScroll.clientHeight - 26;
      var used = E.tracks.length * LANE_H;
      var vpad = Math.max(0, Math.floor((avail - used) / 2));
      body.style.setProperty('--tl-vpad', vpad + 'px');
      elHeads.appendChild(D.el('div', { class: 'tl-heads-gap' }));
    }

    E.tracks.forEach(function (t) {
      elHeads.appendChild(headRow(t));
      var lane = D.el('div', { class: 'tl-lane k-' + t.kind + (t.locked ? ' is-locked' : ''), 'data-id': t.id });
      lane.style.width = w + 'px';
      clipsOf(t.id).forEach(function (c) { lane.appendChild(clipEl(c)); });
      elLanes.appendChild(lane);
    });

    if (!E.tracks.length) {
      elLanes.appendChild(D.el('div', { class: 'empty-note', text: '트랙이 없습니다. 트랙 추가를 누르세요.' }));
    }

    elInner.style.width = w + 'px';
    renderRuler();
    setPlayhead(E.playhead, true, true);
    paintSelection();
    D.$('#tcTotal').textContent = D.fmtTime(contentEnd());
    if (!snapLine) {
      snapLine = D.el('div', { class: 'snapline' });
      elInner.appendChild(snapLine);
    } else elInner.appendChild(snapLine);
    paintMarks();
  }

  function warnOverlap(trackIds) {
    (trackIds || E.tracks.map(function (t) { return t.id; })).forEach(function (tid) {
      var list = clipsOf(tid).slice().sort(function (a, b) { return a.start - b.start; });
      for (var i = 1; i < list.length; i++) {
        if (list[i].start < list[i - 1].start + list[i - 1].dur - 0.001) {
          D.warn('트랙 "' + track(tid).name + '"에서 클립이 겹칩니다: ' +
            D.fmtTime(list[i].start) + ' 부근', 'edit');
          return;
        }
      }
    });
  }

  function selectAll() {
    var ids = E.clips.map(function (c) { return c.id; });
    select(ids);
  }

  var past = [], future = [], lastSnap = null, restoring = false;
  var HISTORY_MAX = 60;

  function histSnap() {
    return JSON.stringify({
      tracks: E.tracks,
      clips: E.clips.map(function (c) {
        var o = {}; Object.keys(c).forEach(function (k) { if (k !== 'el') o[k] = c[k]; });
        return o;
      }),
      selection: E.selection
    });
  }

  function restore(str) {
    var d = JSON.parse(str);
    E.tracks = d.tracks;
    E.clips = d.clips;
    E.selection = d.selection || [];
    restoring = true;
    render();
    D.emit('timeline:changed');
    D.emit('selection:changed', E.selection);
    D.touch();
    restoring = false;
    lastSnap = histSnap();
    E.markIn = null; E.markOut = null;
    paintMarks();
  }

  function undo() {
    if (!past.length) { D.info('되돌릴 것이 없습니다.', 'edit'); return; }
    future.push(lastSnap || histSnap());
    restore(past.pop());
    D.info('되돌렸습니다. (남은 되돌리기 ' + past.length + '회)', 'edit');
  }

  function redo() {
    if (!future.length) { D.info('다시 할 것이 없습니다.', 'edit'); return; }
    past.push(lastSnap || histSnap());
    restore(future.pop());
    D.info('다시 했습니다. (남은 다시하기 ' + future.length + '회)', 'edit');
  }

  function changed() {
    if (!restoring) {
      if (lastSnap !== null) {
        past.push(lastSnap);
        if (past.length > HISTORY_MAX) past.shift();
        future.length = 0;
      }
      lastSnap = histSnap();
    }
    D.emit('timeline:changed');
    D.emit('selection:changed', E.selection);
    D.touch();
  }

  function resetHistory() {
    past.length = 0; future.length = 0; lastSnap = histSnap();
  }

  function laneAt(clientY) {
    var lanes = D.$$('.tl-lane', elLanes);
    for (var i = 0; i < lanes.length; i++) {
      var r = lanes[i].getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return lanes[i];
    }
    return null;
  }

  function startMarquee(ev) {
    var additive = ev.shiftKey || ev.ctrlKey || ev.metaKey;
    var base = additive ? E.selection.slice() : [];
    var x0 = ev.clientX, y0 = ev.clientY;
    var scroll0 = elScroll.scrollLeft, top0 = elScroll.scrollTop;
    var moved = false;

    if (!marquee) marquee = D.el('div', { class: 'marquee' });
    elInner.appendChild(marquee);

    function apply(e) {
      if (!moved && Math.abs(e.clientX - x0) < DRAG_MIN && Math.abs(e.clientY - y0) < DRAG_MIN) return;
      moved = true;

      var sx = x0 + (scroll0 - elScroll.scrollLeft);
      var sy = y0 + (top0 - elScroll.scrollTop);
      var cl = Math.min(sx, e.clientX), cr = Math.max(sx, e.clientX);
      var ct = Math.min(sy, e.clientY), cb = Math.max(sy, e.clientY);

      var ib = elInner.getBoundingClientRect();
      marquee.style.display = 'block';
      marquee.style.left = (cl - ib.left) + 'px';
      marquee.style.top = (ct - ib.top) + 'px';
      marquee.style.width = (cr - cl) + 'px';
      marquee.style.height = (cb - ct) + 'px';

      var lb = elLanes.getBoundingClientRect();
      var t0 = (cl - lb.left) / pps(), t1 = (cr - lb.left) / pps();
      var hit = [];
      D.$$('.tl-lane', elLanes).forEach(function (laneEl) {
        var r = laneEl.getBoundingClientRect();
        if (r.bottom < ct || r.top > cb) return;
        var tr = track(laneEl.dataset.id);
        if (!tr || tr.locked) return;
        clipsOf(tr.id).forEach(function (c) {
          if (c.start < t1 && c.start + c.dur > t0) hit.push(c.id);
        });
      });
      select(base.concat(hit.filter(function (id) { return base.indexOf(id) === -1; })));
    }

    function up(e) {
      window.removeEventListener('pointermove', apply);
      window.removeEventListener('pointerup', up);
      if (marquee) marquee.style.display = 'none';
      if (!moved) { select([]); setPlayhead(tOf(e.clientX)); }
      else D.info('클립 ' + E.selection.length + '개 선택', 'edit');
    }
    window.addEventListener('pointermove', apply);
    window.addEventListener('pointerup', up);
  }

  function bindLanes() {
    elInner.addEventListener('pointerdown', function (ev) {
      if (ev.target.closest('.tl-ruler')) return;
      var clipNode = ev.target.closest('.clip');
      if (!clipNode) { startMarquee(ev); ev.preventDefault(); return; }
      var c = clip(clipNode.dataset.id);
      if (!c) return;
      var t = track(c.trackId);
      if (t.locked) { D.warn('잠긴 트랙의 클립은 편집할 수 없습니다: ' + t.name, 'edit'); return; }

      var additive = ev.shiftKey || ev.ctrlKey;
      if (E.selection.indexOf(c.id) === -1) select([c.id], additive);
      else if (additive) {
        select(E.selection.filter(function (i) { return i !== c.id; }));
        ev.preventDefault();
        return;
      }

      var grip = clipNode.offsetWidth >= 26 ? ev.target.closest('.grip') : null;
      var mode = grip ? (grip.classList.contains('l') ? 'trim-l' : 'trim-r') : 'move';
      startDrag(ev, c, mode);
      ev.preventDefault();
    });

    elRuler.addEventListener('pointerdown', function (ev) {
      elRuler.setPointerCapture(ev.pointerId);
      setPlayhead(tOf(ev.clientX));
      function mv(e) { setPlayhead(tOf(e.clientX)); }
      function up() {
        elRuler.removeEventListener('pointermove', mv);
        elRuler.removeEventListener('pointerup', up);
      }
      elRuler.addEventListener('pointermove', mv);
      elRuler.addEventListener('pointerup', up);
    });
  }

  function startDrag(ev, c, mode) {
    var startX = ev.clientX, startY = ev.clientY;
    var moving = moveSet(selected().length ? selected() : [c]);
    var origin = moving.map(function (m) { return { c: m, start: m.start, dur: m.dur, offset: m.offset, trackId: m.trackId }; });
    var anchor = { start: c.start, dur: c.dur, offset: c.offset };
    var ids = moving.map(function (m) { return m.id; });
    var moved = false;
    var targetLaneId = null;
    var startScroll = elScroll.scrollLeft;
    var lastEv = null, edgeTimer = null;

    D.$$('.clip', elLanes).forEach(function (n) {
      if (ids.indexOf(n.dataset.id) !== -1) n.classList.add('is-drag');
    });

    function apply(e) {
      lastEv = e;
      if (!moved && Math.abs(e.clientX - startX) < DRAG_MIN
                 && Math.abs(e.clientY - startY) < DRAG_MIN) return;
      var dx = ((e.clientX - startX) + (elScroll.scrollLeft - startScroll)) / pps();

      if (mode === 'move') {
        var want = anchor.start + dx;
        var s = snap(want, ids);
        showSnap(s.hit);
        var delta = s.t - anchor.start;
        var minStart = origin.reduce(function (m, o) { return Math.min(m, o.start); }, Infinity);
        if (minStart + delta < 0) delta = -minStart;
        origin.forEach(function (o) { o.c.start = D.round(o.start + delta, 3); });

        var lane = laneAt(e.clientY);
        if (lane && Math.abs(e.clientY - startY) > LANE_H * 0.5) {
          var tt = track(lane.dataset.id);
          if (tt && !tt.locked && tt.kind === c.kind && tt.id !== c.trackId) targetLaneId = tt.id;
          else targetLaneId = null;
        } else targetLaneId = null;
        D.$$('.tl-lane', elLanes).forEach(function (l) { l.classList.toggle('is-drop', targetLaneId === l.dataset.id); });

      } else if (mode === 'trim-l') {
        var ws = snap(anchor.start + dx, ids);
        showSnap(ws.hit);
        var maxStart = anchor.start + anchor.dur - 0.1;
        var ns = D.clamp(ws.t, 0, maxStart);
        var d = ns - anchor.start;
        origin.forEach(function (o) {
          o.c.start = D.round(o.start + d, 3);
          o.c.dur = D.round(o.dur - d, 3);
          o.c.offset = D.round(Math.max(0, o.offset + d), 3);
        });
      } else {
        var we = snap(anchor.start + anchor.dur + dx, ids);
        showSnap(we.hit);
        var nd = Math.max(0.1, we.t - anchor.start);
        var dd = nd - anchor.dur;
        origin.forEach(function (o) { o.c.dur = D.round(Math.max(0.1, o.dur + dd), 3); });
      }

      moved = true;
      origin.forEach(function (o) {
        var n = elLanes.querySelector('.clip[data-id="' + o.c.id + '"]');
        if (!n) return;
        n.style.left = xOf(o.c.start) + 'px';
        n.style.width = Math.max(6, xOf(o.c.dur)) + 'px';
        var sub = n.querySelector('.clip-sub');
        if (sub) sub.textContent = D.fmtDur(o.c.dur) + (o.c.kind === 'caption' ? '' : '  ' + D.fmtTime(o.c.start));
      });
    }

    function edgeScroll() {
      if (!lastEv || !moved) return;
      var r = elScroll.getBoundingClientRect();
      var v = 0;
      if (lastEv.clientX < r.left + EDGE_PX) v = lastEv.clientX - (r.left + EDGE_PX);
      else if (lastEv.clientX > r.right - EDGE_PX) v = lastEv.clientX - (r.right - EDGE_PX);
      if (!v) return;
      var max = elScroll.scrollWidth - elScroll.clientWidth;
      var before = elScroll.scrollLeft;
      elScroll.scrollLeft = D.clamp(before + D.clamp(v, -EDGE_PX, EDGE_PX) * 0.5, 0, max);
      if (elScroll.scrollLeft !== before) apply(lastEv);
    }
    edgeTimer = setInterval(edgeScroll, 16);

    function up() {
      clearInterval(edgeTimer);
      window.removeEventListener('pointermove', apply);
      window.removeEventListener('pointerup', up);
      showSnap(null);
      D.$$('.tl-lane', elLanes).forEach(function (l) { l.classList.remove('is-drop'); });

      if (targetLaneId) {
        origin.forEach(function (o) { if (o.c.kind === c.kind) o.c.trackId = targetLaneId; });
        D.info('클립을 트랙 "' + track(targetLaneId).name + '"으로 이동', 'edit');
      }
      if (moved) {
        var label = mode === 'move' ? '이동' : '트리밍';
        D.info('클립 ' + label + ': ' + c.name + ' → ' + D.fmtTime(c.start) + ' (' + D.fmtDur(c.dur) + ')' +
          (E.sync && c.groupId ? ' · 동기화 그룹 ' + origin.length + '개' : ''), 'edit');
        warnOverlap(origin.map(function (o) { return o.c.trackId; })
          .filter(function (v, i, a) { return a.indexOf(v) === i; }));
      }
      render();
      changed();
    }

    window.addEventListener('pointermove', apply);
    window.addEventListener('pointerup', up);
  }

  function ensureDefaults() {
    if (E.tracks.length) return;
    addTrack('video', '영상 1', true);
    addTrack('audio', '오디오 1', true);
    D.info('기본 트랙 구성: 영상 1, 오디오 1', 'edit');
  }

  function bindWheel() {
    elScroll.addEventListener('wheel', function (ev) {
      var unit = ev.deltaMode === 1 ? 16 : (ev.deltaMode === 2 ? elScroll.clientHeight : 1);
      var dy = ev.deltaY * unit;
      var dx = ev.deltaX * unit;

      if (ev.ctrlKey || ev.metaKey) {
        ev.preventDefault();
        var r = elScroll.getBoundingClientRect();
        var atX = ev.clientX - r.left;
        var t = (elScroll.scrollLeft + atX) / pps();
        var next = D.clamp(pps() * (dy > 0 ? 0.88 : 1.136), 5, 500);
        if (Math.abs(next - pps()) < 0.01) return;
        E.pxPerSec = next;
        render();
        elScroll.scrollLeft = Math.max(0, xOf(t) - atX);
        var z = D.$('#zoom');
        if (z) z.value = E.pxPerSec;
        D.touch();
        return;
      }

      if (ev.shiftKey) return;

      if (dx === 0 && dy === 0) return;
      var max = elScroll.scrollWidth - elScroll.clientWidth;
      if (max <= 0) return;
      var before = elScroll.scrollLeft;
      var after = D.clamp(before + (dx || dy), 0, max);
      if (after === before) return;
      ev.preventDefault();
      elScroll.scrollLeft = after;
    }, { passive: false });
  }

  D.TL = {
    init: function () {
      elHeads = D.$('#tlHeads');
      elLanes = D.$('#tlLanes');
      elRuler = D.$('#tlRuler');
      elInner = D.$('#tlInner');
      elScroll = D.$('#tlScroll');
      elPlayhead = D.$('#playhead');

      elScroll.addEventListener('scroll', function () { elHeads.scrollTop = elScroll.scrollTop; });
      bindWheel();
      bindLanes();
      ensureDefaults();
      render();
    },
    render: render,
    changed: changed,
    addTrack: addTrack,
    removeTrack: removeTrack,
    addClip: addClip,
    removeClips: removeClips,
    splitAt: splitAt,
    setMark: setMark,
    clearMarks: clearMarks,
    deleteSelected: deleteSelected,
    select: select,
    selectAll: selectAll,
    undo: undo,
    redo: redo,
    resetHistory: resetHistory,
    selected: selected,
    clip: clip,
    track: track,
    clipsOf: clipsOf,
    tracks: function () { return E.tracks; },
    setPlayhead: setPlayhead,
    duration: duration,
    contentEnd: contentEnd,
    timeAt: tOf,
    laneAt: laneAt,
    frame: FRAME,
    captionStyle: CAPTION_STYLE,
    setZoom: function (v) {
      E.pxPerSec = D.clamp(v, 5, 500);
      render();
      D.touch();
    }
  };

})(window.D);
