// The RED panel's page: shows what the extension sends, and sends back clicks.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const note = $('note');
  const chat = $('chat');
  let live = null;
  let liveText = '';

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (a && a.getAttribute('href') && a.getAttribute('href').startsWith('red:')) {
      e.preventDefault();
      const { target, from } = JSON.parse(decodeURIComponent(a.getAttribute('href').slice(4)));
      vscode.postMessage({ type: 'link', target, from });
      return;
    }
    const move = e.target.closest('[data-move]');
    if (move) {
      const li = move.closest('li');
      const by = Number(move.dataset.move);
      if (by < 0 && li.previousElementSibling) li.parentNode.insertBefore(li, li.previousElementSibling);
      if (by > 0 && li.nextElementSibling) li.parentNode.insertBefore(li.nextElementSibling, li);
      return;
    }
    const drop = e.target.closest('[data-drop]');
    if (drop) {
      drop.closest('li').classList.toggle('dropped');
      return;
    }
    const b = e.target.closest('button[data-action]');
    if (!b) return;
    e.preventDefault();
    const args = JSON.parse(b.dataset.args || '{}');
    const message = { type: b.dataset.action, ...args };
    if (b.dataset.action === 'submitAnswer') {
      message.text = b.closest('form').querySelector('textarea').value;
    }
    if (b.dataset.action === 'parsons') {
      const items = [...b.closest('.parsons').querySelectorAll('li')];
      message.order = items.filter((li) => !li.classList.contains('dropped')).map((li) => Number(li.dataset.line));
    }
    vscode.postMessage(message);
  });

  $('ask').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = $('question');
    if (!q.value.trim()) return;
    vscode.postMessage({ type: 'ask', text: q.value });
    q.value = '';
  });
  $('question').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('ask').requestSubmit();
    }
  });

  function add(cls, html) {
    const div = document.createElement('div');
    div.className = `msg ${cls}`;
    div.innerHTML = html;
    chat.appendChild(div);
    div.scrollIntoView({ block: 'end' });
    return div;
  }

  function toast(text, cls) {
    const t = document.createElement('div');
    t.className = `toast ${cls || ''}`;
    t.textContent = text;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 5000);
  }

  window.addEventListener('message', ({ data: m }) => {
    switch (m.type) {
      case 'note':
        note.innerHTML = m.html;
        note.scrollTop = 0;
        window.scrollTo(0, 0);
        break;
      case 'chatReset':
        chat.innerHTML = '';
        $('subject').textContent = m.subject;
        break;
      case 'focusQuestion':
        $('question').focus();
        break;
      case 'chatUser':
        add('user', m.html);
        break;
      case 'chatStart':
        liveText = '';
        live = add('tutor streaming', '<p class="thinking">Thinking…</p>');
        break;
      case 'chatDelta':
        liveText += m.text;
        // Hide a trailing learner-record line while it streams in.
        live.textContent = liveText.replace(/\n\s*LEARNER:[^\n]*$/, '');
        break;
      case 'chatDone':
        if (live) {
          if (m.html) live.innerHTML = m.html;
          else live.remove();
          live.classList.remove('streaming');
        }
        live = null;
        break;
      case 'busy':
        $('subject').dataset.busy = m.text || '';
        if (m.text) toast(m.text);
        break;
      case 'toast':
        toast(m.text);
        break;
      case 'error':
        toast(m.text, 'error');
        break;
    }
  });
})();
