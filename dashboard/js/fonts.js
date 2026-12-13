

(function (D) {
  'use strict';

  var F = { list: [], ratios: {}, loaded: false, loading: null };

  var FALLBACK = [
    'Pretendard', 'Malgun Gothic', 'Noto Sans KR', 'Nanum Gothic',
    'Segoe UI', 'Arial', 'Georgia', 'Consolas'
  ];

  var PROBE = '한글 Ag 0123 가나다라마';

  function measure(family, text) {
    var cv = measure._cv || (measure._cv = document.createElement('canvas'));
    var g = cv.getContext('2d');
    g.font = '100px ' + family;
    return Math.round(g.measureText(text).width * 100) / 100;
  }

  function resolves(name) {
    var q = '"' + name.replace(/"/g, '') + '"';
    var a = measure(q + ', serif', PROBE);
    var b = measure(q + ', monospace', PROBE);
    return !(a === measure('serif', PROBE) && b === measure('monospace', PROBE));
  }

  function load() {
    if (F.loading) return F.loading;
    F.loading = fetch('/api/fonts')
      .then(function (r) { return r.json(); })
      .then(function (d) { return d.fonts || []; })
      .catch(function () { return FALLBACK.map(function (n) { return { name: n, ratio: 1 }; }); })
      .then(function (rows) {
        var out = [];
        rows.forEach(function (r) {
          var n = typeof r === 'string' ? r : r.name;
          if (!resolves(n)) return;
          out.push(n);
          F.ratios[n] = (typeof r === 'object' && r.ratio) || 1;
        });
        F.list = out.length ? out : FALLBACK.filter(resolves);
        F.loaded = true;
        D.emit('fonts:loaded', F.list);
        return F.list;
      });
    return F.loading;
  }

  F.head = function (stack) {
    var first = String(stack || '').split(',')[0].trim();
    return first.replace(/^["']|["']$/g, '');
  };

  F.stack = function (name) {
    if (!name) return 'Pretendard, Malgun Gothic, sans-serif';
    return '"' + name + '", Pretendard, "Malgun Gothic", sans-serif';
  };

  F.select = function (current, onChange) {
    var cur = F.head(current);
    var sel = D.el('select', { class: 'input' });

    function fill() {
      sel.innerHTML = '';
      var names = F.list.slice();
      if (cur && names.indexOf(cur) === -1) {
        sel.appendChild(D.el('option', { value: cur, text: cur + ' (이 컴퓨터에 없음)' }));
      }
      names.forEach(function (n) { sel.appendChild(D.el('option', { value: n, text: n })); });
      sel.value = cur;
    }

    fill();
    if (!F.loaded) {
      sel.appendChild(D.el('option', { value: '__loading', text: '폰트 목록 읽는 중...' }));
      load().then(fill);
    }
    sel.addEventListener('change', function () {
      if (sel.value === '__loading') return;
      cur = sel.value;
      onChange(F.stack(cur), cur);
    });
    return sel;
  };

  F.ratio = function (stack) {
    var n = F.head(stack);
    return F.ratios[n] || 1;
  };

  F.load = load;
  F.resolves = resolves;
  D.Fonts = F;
})(window.D);
