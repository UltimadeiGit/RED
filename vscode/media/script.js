// The script demo: edit a script of input, run the program with it, see the pictures.
(function () {
  const vscode = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  $('run').onclick = () => {
    $('log').textContent = '';
    $('shots').innerHTML = '';
    vscode.postMessage({ type: 'run', text: $('script').value });
  };
  window.addEventListener('message', ({ data: m }) => {
    if (m.type === 'script') $('script').value = m.text;
    if (m.type === 'status') $('status').textContent = m.text;
    if (m.type === 'log') $('log').textContent = ($('log').textContent + m.text).slice(-4000);
    if (m.type === 'shots') {
      $('status').textContent = m.status;
      $('shots').innerHTML = m.shots.map((s) => `<figure><img src="${s.src}"><figcaption>${s.name}</figcaption></figure>`).join('');
    }
  });
  vscode.postMessage({ type: 'ready' });
})();
