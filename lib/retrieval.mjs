import { feedbackStyles, feedbackTraits } from './context.mjs'
import { keywords, retrieve } from './knowledge.mjs'
export { knowledgeCount } from './knowledge.mjs'

// Local, deterministic retrieval. No background requests, generated instructions,
// embeddings server, or cached copies that could outlive a retracted vote.
const common = new Set('帮忙 帮我 想要 需要 一下 请你 给我 写一 做一 来个 这个 一份 然后 一些 使用 重新 对话 生成 写个 做个 提供 关于 继续 实现 create write make need use please help want more some your again could would'.split(' '))
const normalize = s => s.normalize('NFKC').toLowerCase().trim()
const clean = s => normalize(s).replace(/[\s\p{P}\p{S}]+/gu, '')
function terms(text) {
  return new Set(keywords(normalize(text)).filter(t => t.length > 1 && !common.has(t) && !/^\d+$/.test(t)))
}

// Task overlap helps rank paraphrases and bilingual prompts. It is insufficient
// by itself to disclose a previous conversation's text.
const tasks = [
  /代码|编程|函数|脚本|实现|算法|\b(?:code|coding|implement|script|function|algorithm)\b/i,
  /报错|修复|排查|崩溃|调试|\b(?:fix|debug|bugs?|error|crash)\b/i,
  /故事|小说|剧情|对白|\b(?:story|fiction|character|dialogue)\b/i,
  /翻译|译成|英译|中译|\b(?:translate|translation)\b/i,
  /改写|润色|文案|撰写|\b(?:rewrite|polish|copywriting)\b/i,
  /要点|提炼|总结|摘要|\b(?:summari[zs]e|summary|recap)\b/i,
  /对比|比较|优缺点|差异|\b(?:compare|comparison|versus|differences?)\b/i,
  /页面|布局|排版|设计|界面|配色|\b(?:ui|ux|design|layout|styling)\b/i,
  /训练|微调|权重|\b(?:training|fine[- ]?tun\w*|lora)\b/i,
  /步骤|教程|操作指南|\b(?:tutorial|guide|steps?)\b/i,
  /计划|安排|规划|\b(?:plan|schedule)\b/i
]
// Cross-thread style hints are exclusively fixed labels from feedbackStyles.
function rank({ query, mode, model, feedbackKey, threadId, projectId, settings = {}, items = [] }) {
  const empty = { positive: [], negative: [] }
  const scope = settings.memoryScope ?? 'thread'
  const remote = !['local', 'heretic', 'luna'].includes(model)
  if (!threadId || !query || !['global','project'].includes(scope) ||
      (scope === 'project' && !projectId) || (remote && settings.memoryCloud !== true)) return empty
  const max = Number.isInteger(settings.memoryLimit) ? Math.max(1, Math.min(5, settings.memoryLimit)) : 3
  const unique = new Map()
  for (const item of items) {
    if (!item?.threadId || !item.messageId || item.threadId === threadId) continue
    if (scope === 'project' && item.projectId !== projectId) continue
    if (feedbackKey ? item.feedbackKey !== feedbackKey : item.model !== model) continue
    const id = item.threadId + ':' + item.messageId
    const previous = unique.get(id)
    if (!previous || (item.updated || 0) >= (previous.updated || 0)) unique.set(id, item)
  }

  const now = Date.now(), key = clean(query), asked = terms(query)
  const queryTasks = tasks.filter(pattern => pattern.test(query))
  const wanted = feedbackTraits.filter(([, , pattern]) => pattern.test(query)).map(([label]) => label)
  const corpus = [], counts = new Map()
  for (const item of unique.values()) {
    if (item.error || item.cancelled || item.canceled || item.truncated || ![1,-1].includes(item.vote) || typeof item.answer !== 'string' || (!item.answer.trim()&&!item.savedStyles?.length)) continue
    const question = String(item.question ?? '').slice(0, 1024).normalize('NFKC')
    const answer = item.answer.slice(0, 2048).trim().normalize('NFKC')
    const words = terms(question)
    const overlap = [...asked].filter(term => words.has(term))
    for (const term of overlap) counts.set(term, (counts.get(term) || 0) + 1)
    corpus.push({ item, question, answer, words, overlap })
  }
  const weight = term => 1 + Math.log((corpus.length + 1) / ((counts.get(term) || 0) + 1))
  const total = [...asked].reduce((s,t) => s + weight(t), 0)
  const matched = [], balance = new Map()
  for (const { item, question, answer, words, overlap } of corpus) {
    const labels = (item.savedStyles||feedbackStyles(answer)).slice(0,3)
    const format = wanted.some(label => labels.includes(label))
    const task = queryTasks.some(pattern => pattern.test(question))
    const exact = key.length >= 2 && clean(question) === key
    const coverage = total ? overlap.reduce((sum, t) => sum + weight(t), 0) / total : 0
    const precision = overlap.length / (words.size || 1)
    const relevance = Math.sqrt(coverage * precision)
    const related = exact || (overlap.length >= 2 && relevance >= .26) ||
      (overlap.length === 1 && (relevance >= .56 || overlap[0].length >= 5 && relevance >= .3))
    const dayAge = Math.max(0, now - (item.updated || 0)) / 86400000
    const score = 10 * Number(exact) + 6 * relevance + 2 * Number(related) +
      Number(task) + .7 * Number(format) + .3 * Number(item.mode === mode) +
      .2 * Number(item.projectId === projectId) + .1 * Number(item.model === model) + .5 / (1 + dayAge / 60)
    // A single vote supplies weak general guidance, even for an unrelated new
    // prompt. Related votes carry more weight. Opposite votes for one format
    // cancel instead of asking the model to both imitate and avoid it.
    const strength = exact ? 5 : related ? 3 : task || format ? 2 : 1
    for (const label of labels) balance.set(label, (balance.get(label) || 0) + strength * item.vote)
    matched.push({item,score,labels})
  }

  matched.sort((a,b) => b.score - a.score || b.item.updated - a.item.updated)
  const selected = [], seen = new Set()
  for (const row of matched) {
    const labels = row.labels.filter(label=>!seen.has(label)&&Math.sign(balance.get(label))===row.item.vote)
    if (!labels.length) continue
    for (const label of labels) seen.add(label)
    selected.push({...row,text:labels.join('、')})
  }
  const top = selected.slice(0, max)
  if (top.length > 1 && top.every(r => r.item.vote === top[0].item.vote)) {
    const other = selected.find(r => r.item.vote !== top[0].item.vote && r.score >= top.at(-1).score * .75)
    if (other) top[top.length - 1] = other
  }
  for (const {item, text} of top) {
    const { threadId, messageId, vote } = item
    empty[vote > 0 ? 'positive' : 'negative'].push({ threadId, messageId, example: text })
  }
  return empty
}

export async function recall(input = {}) {
  const query = String(input.query ?? '').slice(0, 2048).trim()
  const documents = input.settings?.knowledgeEnabled === false ? [] : await retrieve(query, input.folder)
  return { documents, ...rank({ ...input, query }) }
}
