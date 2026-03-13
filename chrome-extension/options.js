import { classifyRelayCheckException, classifyRelayCheckResponse } from './options-validation.js'

const DEFAULT_PORT = 18792

function clampPort(value) {
  const n = Number.parseInt(String(value || ''), 10)
  if (!Number.isFinite(n)) return DEFAULT_PORT
  if (n <= 0 || n > 65535) return DEFAULT_PORT
  return n
}

function updateRelayUrl(port) {
  const el = document.getElementById('relay-url')
  if (!el) return
  el.textContent = `http://127.0.0.1:${port}/`
}

function setStatus(kind, message) {
  const status = document.getElementById('status')
  if (!status) return
  status.dataset.kind = kind || ''
  status.textContent = message || ''
}

async function checkRelayReachable(port) {
  const url = `http://127.0.0.1:${port}/json/version`
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'relayCheck',
      url,
    })
    const result = classifyRelayCheckResponse(res, port)
    if (result.action === 'throw') throw new Error(result.error)
    setStatus(result.kind, result.message)
  } catch (err) {
    const result = classifyRelayCheckException(err, port)
    setStatus(result.kind, result.message)
  }
}

async function load() {
  const stored = await chrome.storage.local.get(['relayPort', 'autoAttachDomains'])
  const port = clampPort(stored.relayPort)
  const domains = Array.isArray(stored.autoAttachDomains) ? stored.autoAttachDomains.join('\n') : ''
  document.getElementById('port').value = String(port)
  document.getElementById('domains').value = domains
  updateRelayUrl(port)
  await checkRelayReachable(port)
}

async function save() {
  const portInput = document.getElementById('port')
  const domainsInput = document.getElementById('domains')
  const port = clampPort(portInput.value)
  const domains = String(domainsInput.value || '')
    .split(/[\n,]/)
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)
  await chrome.storage.local.set({ relayPort: port, autoAttachDomains: domains })
  portInput.value = String(port)
  domainsInput.value = domains.join('\n')
  updateRelayUrl(port)
  await checkRelayReachable(port)
}

document.getElementById('save').addEventListener('click', () => void save())
void load()
