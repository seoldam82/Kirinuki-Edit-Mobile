(function (D) {
  'use strict';

  var KEY = 'edit-dashboard-layout-v1';

  var GUTTERS = [
    {
      sel: '#gAiC1', axis: 'x', grid: '.ai-grid', v: '--ai-c1', label: '스타일 패널 너비',
      sizeFrom: '#paneStyle', flexSel: '#view-ai .fb-main', dir: 1, min: 240, flexMin: 340
    },
    {
      sel: '#gFbR2', grid: '.fb-grid', label: '영상 칸',
      axis: function () { return vert() ? 'x' : 'y'; },
      v: function () { return vert() ? '--fb-sw' : '--fb-sh'; },
      dir: function () { return vert() ? 1 : -1; },
      sizeFrom: '.fb-side', flexSel: '#paneVideo', min: 150, flexMin: 200
    },
    {
      sel: '#gUeC1', axis: 'x', grid: '.ue-grid', v: '--ue-c1', label: '소스 칸 너비',
      sizeFrom: '#view-edit .ue-pool', flexSel: '#view-edit .ue-vpane', dir: 1, min: 160, flexMin: 280
    },
    {
      sel: '#gUeC3', axis: 'x', grid: '.ue-grid', v: '--ue-c3', label: '인스펙터 너비',
      sizeFrom: '#view-edit .ue-inspector', flexSel: '#view-edit .ue-vpane', dir: -1, min: 200, flexMin: 280
    },
    {
      sel: '#gUeR', axis: 'y', grid: '.ue-grid', v: '--ue-tl-h', label: '타임라인 높이',
      sizeFrom: '#view-edit .ue-timeline', flexSel: '#view-edit .ue-vpane', dir: -1, min: 130, flexMin: 160
    }
  ];

  function val(x) { return typeof x === 'function' ? x() : x; }

  var saved = {};

  function load() {
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; }
    catch (e) { saved = {}; }
  }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); }
    catch (e) {  }
  }

  function px(v) { return Math.round(v) + 'px'; }
  function sizeOf(el, axis) {
    var r = el.getBoundingClientRect();
    return axis === 'x' ? r.width : r.height;
  }

  function aspect() {
    var c = (D.state.review && D.state.review.canvas)
      || (D.state.layout && D.state.layout.canvas);
    if (!c || !c[0] || !c[1]) return 16 / 9;
    return c[0] / c[1];
  }

  function vert() { return aspect() < 1; }

  function defaults() {
    var W = window.innerWidth, H = window.innerHeight;
    var v = vert();
    return {
      '--ai-c1': px(D.clamp(W * 0.29, 300, 560)),
      '--ai-c2': px(D.clamp(W * 0.25, 280, 460)),
      '--fb-c1': px(D.clamp(W * (v ? 0.22 : 0.24), 220, 460)),
      '--fb-r1': px(D.clamp(H * 0.42, 180, 620)),
      '--fb-sh': px(D.clamp(H * 0.26, 160, 320)),
      '--fb-rw': px(D.clamp(W * 0.17, 220, 380)),
      '--fb-sw': px(D.clamp(W * 0.24, 240, 460)),
      '--fb-rh': px(D.clamp(H * 0.24, 150, 300)),
      '--ue-c1': px(D.clamp(W * 0.16, 200, 360)),
      '--ue-c3': px(D.clamp(W * 0.19, 240, 420)),
      '--ue-tl-h': px(D.clamp(H * 0.34, 200, 460))
    };
  }

  function apply() {
    var def = defaults();
    Object.keys(def).forEach(function (k) {
      var v = saved[k] || def[k];
      D.$$('.ai-grid, .fb-grid, .ue-grid').forEach(function (g) { g.style.setProperty(k, v); });
    });
    D.$$('.fb-grid').forEach(function (g) { g.classList.toggle('is-vert', vert()); });
  }

  function reflow(quiet) {
    apply();
    ['ai', 'fb', 'ue'].forEach(function (which) {
      var list = GUTTERS.filter(function (g) { return g.grid.indexOf(which) !== -1; });
      ['x', 'y'].forEach(function (axis) {
        var group = list.filter(function (g) { return val(g.axis) === axis; });
        if (!group.length) return;
        var flex = D.$(group[0].flexSel);
        var grid = D.$(group[0].grid);
        if (!flex || !grid || !flex.offsetParent) return;
        var deficit = group[0].flexMin - sizeOf(flex, axis);
        if (deficit <= 1) return;
        group.slice().sort(function (a, b) {
          return sizeOf(D.$(b.sizeFrom), axis) - sizeOf(D.$(a.sizeFrom), axis);
        }).forEach(function (g) {
          if (deficit <= 1) return;
          var cur = sizeOf(D.$(g.sizeFrom), axis);
          var next = Math.max(g.min, cur - deficit);
          deficit -= (cur - next);
          grid.style.setProperty(val(g.v), px(next));
        });
      });
    });
  }

  function afterResize() {
    if (D.Feedback) D.Feedback.refresh();
  }

  function bind(g) {
    var el = D.$(g.sel);
    if (!el) return;
    var grid = D.$(g.grid);

    el.addEventListener('pointerdown', function (ev) {
      if (ev.button !== 0) return;
      ev.preventDefault();
      el.setPointerCapture(ev.pointerId);
      el.classList.add('is-drag');
      document.body.classList.add('is-resizing');

      var axis = val(g.axis), v = val(g.v), dir = val(g.dir);
      var start = axis === 'x' ? ev.clientX : ev.clientY;
      var startSize = sizeOf(D.$(g.sizeFrom), axis);
      var flexSize = sizeOf(D.$(g.flexSel), axis);
      var max = startSize + flexSize - g.flexMin;
      var frame = null, last = startSize;

      function move(e) {
        var now = axis === 'x' ? e.clientX : e.clientY;
        last = D.clamp(startSize + dir * (now - start), g.min, Math.max(g.min, max));
        grid.style.setProperty(v, px(last));
        if (frame) return;
        frame = requestAnimationFrame(function () { frame = null; afterResize(); });
      }

      function up() {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.classList.remove('is-drag');
        document.body.classList.remove('is-resizing');
        saved[v] = px(last);
        save();
        afterResize();
      }

      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });

    el.addEventListener('dblclick', function () {
      var v = val(g.v);
      delete saved[v];
      grid.style.setProperty(v, defaults()[v]);
      save();
      afterResize();
    });
  }

  D.Split = {
    init: function () {
      load();
      apply();
      GUTTERS.forEach(bind);
      reflow(true);
      window.addEventListener('resize', function () { reflow(true); });
    },
    reset: function () {
      saved = {};
      save();
      apply();
      afterResize();
    },
    reflow: reflow
  };

})(window.D);
