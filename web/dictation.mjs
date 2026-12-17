// The native host runs the offline recognizer. Keep text provisional
// until completion so cancelling a session leaves both selection and draft intact.
export function dictate(input, toast, onLevel) {
  const bridge = window.chrome?.webview
  if (!bridge) return toast('本机听写需要通过 GLMCode 桌面程序打开。')
  if (!input?.isConnected || input.disabled || input.readOnly || document.getElementById('offline-dictation')) return
  const id = crypto.randomUUID()
  const before = input.value, start = input.selectionStart, end = input.selectionEnd
  const dialog = document.createElement('dialog')
  dialog.id = 'offline-dictation'
  dialog.dataset.session = id
  dialog.setAttribute('aria-labelledby', 'dictation-title')
  dialog.style.cssText = 'padding:22px;width:min(380px,calc(100vw - 30px));box-sizing:border-box'
  dialog.innerHTML = '<div style="display:flex;align-items:center;gap:9px">' +
    '<span aria-hidden="true" style="width:10px;height:10px;border-radius:100%;background:var(--muted)"></span>' +
    '<strong id="dictation-title" role="status">正在启动本机听写…</strong>' +
    '<time style="margin-left:auto;color:var(--muted);font-variant-numeric:tabular-nums"></time></div>' +
    '<p style="color:var(--muted);font-size:13px;margin:10px 0">简体中文 · 离线识别 · 最长 60 秒</p>' +
    '<output aria-live="polite" style="display:block;padding:12px 14px;background:var(--side);border-radius:12px;min-height:46px;max-height:30vh;overflow:auto;overflow-wrap:anywhere">请等待麦克风就绪</output>' +
    '<div style="display:flex;justify-content:flex-end;gap:8px;margin-top:18px">' +
    '<button type="button" class="secondary">取消</button>' +
    '<button type="button" class="primary" style="background:var(--text);color:var(--bg)" disabled>停止并插入</button></div>'
  const title = dialog.querySelector('strong'), dot = dialog.querySelector('span')
  const time = dialog.querySelector('time'), preview = dialog.querySelector('output')
  const [cancel, stop] = dialog.querySelectorAll('button')
  const lifetime = new AbortController()
  const {signal} = lifetime
  let text = '', timer, timeout
  const host = action => bridge.postMessage('dictate:' + action + ':' + id)
  function finish(commit = false, error = '') {
    if (signal.aborted) return
    lifetime.abort()
    clearInterval(timer)
    clearTimeout(timeout)
    bridge.removeEventListener('message', receive)
    onLevel?.(0)
    const status = dialog.querySelector('#toast')
    if (status) document.body.append(status)
    dialog.close()
    dialog.remove()
    if (error) return toast(error)
    if (!commit) return
    if (!text) return toast('未识别到语音，请靠近麦克风重试。')
    if (!input.isConnected || input.disabled || input.readOnly || input.value !== before) {
      return toast('原输入框已更改，听写内容未插入。')
    }
    const room = input.maxLength < 0 ? text.length : Math.max(0, input.maxLength - before.length + end - start)
    input.focus()
    input.setRangeText(text.slice(0, room), start, end, 'end')
    input.dispatchEvent(new Event('input', {bubbles:true}))
    if (room < text.length) toast('已达输入框字数上限，部分听写内容未插入。')
  }
  function abort(error = '') {
    if (signal.aborted) return
    try { host('cancel') } finally { finish(false, error) }
  }
  function receive({data}) {
    if (data?.type !== 'dictation' || data.id !== id || signal.aborted) return
    switch (data.state) {
      case 'level': onLevel?.(Number(data.text)); break
      case 'listening': {
        title.textContent = '正在听写'
        dot.style.background = '#e44b51'
        preview.textContent = '请说话，停顿后确认识别内容'
        stop.disabled = false
        stop.focus()
        const began = performance.now()
        const tick = () => { time.textContent = Math.min(60, Math.floor((performance.now() - began) / 1000)) + ' 秒' }
        tick()
        timer = setInterval(tick, 500)
        break
      }
      case 'rejected':
        preview.textContent = text || '请说话，停顿后确认识别内容'
        break
      case 'partial':
        preview.textContent = text + (data.text || '')
        preview.scrollTop = preview.scrollHeight
        break
      case 'text':
        if (typeof data.text !== 'string') break
        text += data.text
        preview.textContent = text
        preview.scrollTop = preview.scrollHeight
        break
      case 'done': finish(true); break
      case 'cancel': finish(); break
      case 'error': finish(false, data.text || '本机听写未能完成。'); break
    }
  }
  stop.onclick = () => {
    if (stop.disabled) return
    stop.disabled = true
    clearInterval(timer)
    dot.style.background = 'var(--muted)'
    title.textContent = '正在结束听写…'
    host('stop')
  }
  cancel.onclick = () => abort()
  dialog.addEventListener('keydown', e => e.stopPropagation())
  dialog.addEventListener('cancel', e => { e.preventDefault(); abort() })
  dialog.addEventListener('close', () => abort(), {signal})
  window.addEventListener('blur', () => abort(), {signal})
  window.addEventListener('pagehide', () => abort(), {signal})
  bridge.addEventListener('message', receive)
  document.body.append(dialog)
  dialog.showModal()
  timeout = setTimeout(() => abort('本机听写超时，已停止。'), 76000)
  host('start')
}
