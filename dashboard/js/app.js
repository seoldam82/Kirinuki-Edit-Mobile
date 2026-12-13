(function (D) {
  'use strict';

  var E = D.state.editor;

  function showView(name) {
    if (name === 'user') name = 'ai';
    D.$$('.mtab').forEach(function (b) { b.classList.toggle('is-active', b.dataset.view === name); });
    D.$$('.view').forEach(function (v) { v.classList.toggle('is-active', v.id === 'view-' + name); });
    D.Split.reflow(true);
    if (name === 'ai') { D.Feedback.refresh(); if (D.Feedback.livePreview) D.Feedback.livePreview(); }
    if (D.UserEdit) D.UserEdit.shown(name === 'edit');
  }

  function applyState(data) {
    if (!data) return;
    var pr = data.project || {};
    D.state.project = {
      id: pr.id || null,
      name: pr.name || '이름 없는 프로젝트',
      createdAt: pr.createdAt || null,
      savedAt: data.savedAt || null,
      style: pr.style || (data.ai && data.ai.styleName) || ''
    };
    D.state.editNotes = data.editNotes || [];
    D.Log.setProject(data.log || []);
    D.state.render = {
      dir: (data.render && data.render.dir) || '',
      out: (data.render && data.render.out) || '',
      base: (data.render && data.render.base) || 'ko',
      opts: (data.render && data.render.opts) || null
    };
    if (data.ai) {
      D.state.ai.drops = data.ai.drops || { 'analyze.src': [], 'analyze.edited': [], 'apply.target': [], 'apply.assets': [] };
      D.state.ai.styleName = data.ai.styleName || '';
      D.state.ai.styles = data.ai.styles || [];
      D.state.ai.styleSel = data.ai.styleSel || '';
      D.state.ai.selectedStyleId = null;
      D.state.ai.prompt = data.ai.prompt || '';
      D.state.ai.langs = data.ai.langs || [];
      D.state.ai.outputMode = data.ai.outputMode || 'each';
      D.state.ai.aspect = data.ai.aspect || '';
      D.state.ai.policy = data.ai.policy || 'on-demand';
    }
    D.state.layout = data.layout || null;
    if (data.editor) {
      E.assets = data.editor.assets || [];
      E.tracks = data.editor.tracks || [];
      E.clips = data.editor.clips || [];
      E.duration = data.editor.duration || 60;
      E.pxPerSec = data.editor.pxPerSec || 60;
      E.playhead = data.editor.playhead || 0;
      E.sync = data.editor.sync !== false;
      E.snap = data.editor.snap !== false;
      E.selection = [];
    }

    D.AI.refresh();
    D.Feedback.load(data.review || null);
    if (D.UserEdit) D.UserEdit.load(data.review || null);
    if (D.Projects) D.Projects.markClean();
    showNotes();

    var missing = E.assets.filter(function (a) {
      return !D.files[a.fid] && !a.path;
    }).length;
    if (missing) {
      D.warn('파일 ' + missing + '개는 경로도 없어 연결할 수 없습니다. '
        + '추가 소스에 끌어다 놓으세요.', 'project');
    }
  }

  function showNotes() {
    var n = D.state.editNotes || [];
    if (!n.length) return;
    D.info('편집 내역 ' + n.length + '줄 - ' + (D.state.project.name || ''), 'project');
    n.forEach(function (t, i) { D.info('  ' + (i + 1) + '. ' + t, 'edit'); });
  }

  function saveProject() { D.Projects.save({ force: true }); }

  function resetProject() {
    D.modal.open({
      title: '이 프로젝트 비우기',
      body: '<p class="hint"><b>' + D.esc(D.state.project.name || '') + '</b> 의 타임라인 · 선택 파일 · '
        + '레이아웃 · 편집 메모를 지웁니다. 스타일 목록은 남습니다.</p>',
      buttons: [
        {
          label: '비우기', class: 'btn-danger', onClick: function () {
            E.assets.forEach(function (a) { if (a._url) URL.revokeObjectURL(a._url); });
            var blank = D.Projects.blank(D.state.project.name);
            blank.project.id = D.state.project.id;
            blank.project.createdAt = D.state.project.createdAt;
            applyState(blank);
            D.Split.reset();
            D.Projects.save({ silent: true, thumb: false, force: true });
            D.info('프로젝트를 비웠습니다: ' + D.state.project.name, 'project');
          }
        },
        { label: '취소' }
      ]
    });
  }

  function isTyping(t) {
    if (t && t.tagName === 'INPUT' && /^(range|checkbox|radio|button|color)$/.test(t.type)) return false;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  }

  function bindKeys() {
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { D.modal.close(); return; }

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
        ev.preventDefault(); saveProject(); return;
      }
      if (isTyping(ev.target)) return;
      var userView = D.$('#view-ai').classList.contains('is-active');
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === 'p') {
        ev.preventDefault(); D.Projects.showManager(!D.Projects.isManagerOpen()); return;
      }
      if (D.Projects.isManagerOpen()) return;
      if (D.UserEdit && D.$('#view-edit') && D.$('#view-edit').classList.contains('is-active')) { D.UserEdit.key(ev); return; }
      if (!userView) return;

      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault();
        if (ev.shiftKey) D.Feedback.redo(); else D.Feedback.undo();
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'y') {
        ev.preventDefault(); D.Feedback.redo(); return;
      }

      var v = D.Feedback.video();
      switch (ev.key) {
        case ' ':
          ev.preventDefault(); D.Feedback.toggle(); break;
        case 'ArrowLeft':
          ev.preventDefault();
          v.currentTime = Math.max(0, v.currentTime - (ev.shiftKey ? 1 : 0.1));
          break;
        case 'ArrowRight':
          ev.preventDefault();
          v.currentTime = Math.min(v.duration || 0, v.currentTime + (ev.shiftKey ? 1 : 0.1));
          break;
        case 'Home':
          ev.preventDefault(); v.currentTime = 0; break;
        case 'End':
          ev.preventDefault(); v.currentTime = v.duration || 0; break;
        default: break;
      }
    });
  }

  function boot() {
    D.Log.mount();
    D.info('대시보드 시작', 'app');

    D.$$('.mtab').forEach(function (b) {
      b.addEventListener('click', function () { showView(b.dataset.view); });
    });

    D.$('#modalClose').addEventListener('click', D.modal.close);
    D.$('#modalBackdrop').addEventListener('click', function (e) {
      if (e.target === e.currentTarget) D.modal.close();
    });

    D.$('#btnProjSave').addEventListener('click', saveProject);

    D.Server.start();
    D.Projects.init();
    D.AI.mount();
    D.AI.bindServer();
    D.Feedback.mount();
    D.Split.init();
    bindKeys();

    var saved = D.loadLocal();
    if (saved && saved.editor && (saved.editor.clips || []).length) {
      applyState(saved);
      D.info('이어서 편집합니다: ' + D.state.project.name
        + ' (' + (saved.savedAt || '').slice(0, 19).replace('T', ' ') + ')', 'project');
      D.Projects.ensureId();
      freshenFromDisk(saved);
    } else if (saved) {
      applyState(saved);
      D.Projects.showManager(true);
    } else {
      applyState(D.Projects.blank('첫 프로젝트'));
      D.info('편집 한 편이 프로젝트 하나입니다. 메뉴에서 새 프로젝트를 만들거나 '
        + '프로젝트 매니저에서 기존 편집을 여세요.', 'app');
      D.Projects.showManager(true);
    }

    window.addEventListener('resize', function () { D.Feedback.refresh(); });
    window.addEventListener('beforeunload', D.saveLocal);
  }

  function mergeUserBits(disk, mine) {
    var dr = disk.review || (disk.review = {});
    var mr = mine.review || {};
    if (mr.prompt) dr.prompt = mr.prompt;
    if (mr.notes && mr.notes.length) dr.notes = mr.notes;
    if (mr.drop && mr.drop.length) dr.drop = mr.drop;
    if (mr.restore && mr.restore.length) dr.restore = mr.restore;
    if (mr.ripple === false) dr.ripple = false;
    var caps = dr.captions || [];
    (mr.captions || []).forEach(function (c) {
      if (c.by !== 'user') return;
      var key = (c.orig != null ? c.orig : c.text);
      var row = null;
      for (var i = 0; i < caps.length; i++) {
        if (caps[i].text === key) { row = caps[i]; break; }
      }
      if (!row) {
        for (var j = 0; j < caps.length; j++) {
          if (caps[j].text === c.text) { row = caps[j]; break; }
        }
      }
      if (!row) return;
      row.text = c.text;
      row.by = 'user';
      if (c.orig != null) row.orig = c.orig;
      if (c.speaker) row.speaker = c.speaker;
      if (c.s2 != null) row.s2 = c.s2;
    });
    return disk;
  }

  function freshenFromDisk(saved) {
    var id = (saved.project || {}).id;
    if (!id) return;
    fetch('/api/project?id=' + encodeURIComponent(id))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok || !d.project) return;
        var disk = d.project.savedAt || '';
        var mine = saved.diskAt || '';
        if (!disk) return;
        if (disk === mine) { D.Projects.diskAt = disk; return; }
        if (D.Projects.dirty) {
          mergeUserBits(d.project, saved);
          d.project.project = d.project.project || {};
          d.project.project.id = id;
          applyState(d.project);
          D.state.diskAt = disk;
          D.saveLocal();
          D.Projects.dirty = false;
          D.Projects.diskAt = disk;
          D.info('폴더가 더 새것이라 다시 읽고, 고쳐 두신 것(프롬프트 · 쪽지 · '
            + '빼기 · 되살리기 · 자막 고침)은 그대로 얹었습니다 ('
            + disk.slice(0, 19).replace('T', ' ') + ')', 'project');
          if (D.Feedback && D.Feedback.refresh) D.Feedback.refresh();
          return;
        }
        d.project.project = d.project.project || {};
        d.project.project.id = id;
        applyState(d.project);
        D.state.diskAt = disk;
        D.saveLocal();
        D.Projects.dirty = false;
        D.Projects.diskAt = disk;
        D.info('폴더가 더 새것이라 다시 읽었습니다 ('
          + disk.slice(0, 19).replace('T', ' ') + ')', 'project');
        if (D.Feedback && D.Feedback.refresh) D.Feedback.refresh();
      })
      .catch(function () {  });
  }

  D.applyState = applyState;
  D.showView = showView;
  D.resetProject = resetProject;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

})(window.D);
