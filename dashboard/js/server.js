

(function (D) {
  'use strict';

  var S = {
    online: false,
    jobsDir: '',
    id: 'dash-' + Math.random().toString(36).slice(2, 10) + '-' + Date.now().toString(36),
    interval: 3000,
    timer: null,
    warned: false
  };

  function setBadge() {
    var el = D.$('#srvState');
    if (!el) return;
    el.classList.toggle('is-on', S.online);
    el.classList.toggle('is-off', !S.online);
    el.title = S.online
      ? '로컬 서버 연결됨 · 작업을 파일로 넘깁니다\n' + S.jobsDir
      : '로컬 서버 없음 · 작업을 클립보드로 넘깁니다';
    var t = el.querySelector('span');
    if (t) t.textContent = S.online ? '서버' : '서버 없음';
  }

  function post(path, body) {
    return fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }

  function ping() {
    return post('/api/ping', { id: S.id, hidden: document.hidden }).then(function () {
      if (S.online) return;
      S.online = true;
      S.warned = false;
      setBadge();
      D.emit('server:online');
      fetch('/api/status').then(function (r) { return r.json(); }).then(function (st) {
        S.jobsDir = st.jobsDir || '';
        if (st.pingInterval && st.pingInterval * 1000 !== S.interval) {
          S.interval = st.pingInterval * 1000;
          clearInterval(S.timer);
          S.timer = setInterval(ping, S.interval);
        }
        setBadge();
        D.info('로컬 서버에 연결되었습니다. 작업을 파일로 넘깁니다: ' + S.jobsDir, 'server');
      }).catch(function () {
        D.info('로컬 서버에 연결되었습니다.', 'server');
      });
    }).catch(function () {
      if (S.online) {
        S.online = false;
        setBadge();
        D.warn('로컬 서버 연결이 끊겼습니다. 작업은 클립보드로 넘어갑니다.', 'server');
      } else if (!S.warned) {
        S.warned = true;
        setBadge();
        D.info('정적 서버로 열렸습니다. 작업은 클립보드로 넘어갑니다. ' +
          '파일로 넘기려면 대시보드.cmd 로 여세요.', 'server');
      }
    });
  }

  S.start = function () {
    if (S.timer) clearInterval(S.timer);
    ping();
    S.timer = setInterval(ping, S.interval);

    document.addEventListener('visibilitychange', function () { ping(); });
    document.addEventListener('freeze', function () {
      try {
        navigator.sendBeacon('/api/ping',
          new Blob([JSON.stringify({ id: S.id, hidden: true })], { type: 'application/json' }));
      } catch (e) {  }
    });

    window.addEventListener('pagehide', function () {
      if (!S.online) return;
      try {
        navigator.sendBeacon('/api/bye',
          new Blob([JSON.stringify({ id: S.id })], { type: 'application/json' }));
      } catch (e) {  }
    });
  };

  S.submit = function (kind, prompt, job) {
    if (!S.online) {
      D.copy(prompt, kind + ' 프롬프트');
      D.info(kind + ' 작업을 클립보드로 넘겼습니다. Claude Code에 붙여넣으면 실행됩니다.', 'handoff');
      D.toast(kind + ' 작업 복사됨 - 붙여넣으세요');
      return;
    }
    post('/api/job', { kind: kind, prompt: prompt, job: job }).then(function (r) {
      D.info(kind + ' 작업을 파일로 넘겼습니다: ' + r.job, 'handoff');
      D.toast(kind + ' 작업 저장됨 - ' + r.name);
    }).catch(function (e) {
      D.error('작업 저장 실패(' + e.message + '). 클립보드로 넘깁니다.', 'handoff');
      D.copy(prompt, kind + ' 프롬프트');
    });
  };

  S.listStyles = function () {
    return fetch('/api/styles').then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  };
  S.saveStyle = function (data) { return post('/api/style/save', { data: data }); };
  S.deleteStyle = function (file) { return post('/api/style/delete', { file: file }); };

  S.startRender = function (body) { return post('/api/render', body); };
  S.renderStatus = function (id) {
    return fetch('/api/render/status?id=' + encodeURIComponent(id))
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
  };

  D.Server = S;
})(window.D);
