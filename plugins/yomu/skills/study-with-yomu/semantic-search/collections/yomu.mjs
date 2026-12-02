// Collection: the Yomu Japanese learning archive (yomu-data).
// A collection module is the only place that knows a data source's layout.
// It exports:
//   name        - collection id (also the index file suffix)
//   model       - embedding model id (optional; core default otherwise)
//   typeLabels  - display labels for item types (optional)
//   extractItems() -> [{ id, type, title, text, source, meta }]
// The core indexer/searcher never assume a language or a file layout.
import fs from 'node:fs';
import path from 'node:path';

export const name = 'yomu';
export const model = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';
export const typeLabels = {
  vocab: '单词', grammar: '语法', article: '文章',
  sentence: '句子', thread: '问答', attempt: '输出', note: '笔记',
};

// Data locations: override with env vars when the tool moves to another
// machine or the data lives elsewhere; defaults are HOME-relative, never
// hard-coded absolute paths.
const DATA = process.env.YOMU_DATA_DIR
  || path.join(process.env.HOME, 'workspace/yomu-data/archive/v1');
const KANA = process.env.YOMU_KANA_PATH
  || path.join(process.env.HOME, 'workspace/user/japanese-kana-code-mnemonics.md');

function readJsonl(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl')).sort()) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf-8').split('\n')) {
      if (!line.trim()) continue;
      try { out.push(JSON.parse(line).data); } catch { /* skip bad line */ }
    }
  }
  return out;
}
const clean = (parts) => parts.filter((x) => x && String(x).trim()).join(' ');
const trunc = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);

export function extractItems() {
  const items = [];
  const seen = new Set();
  const add = (item) => {
    if (!item.text || !item.text.trim() || seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  };

  // vocabulary / grammar records
  for (const r of readJsonl(path.join(DATA, 'learning'))) {
    const ex = (r.examples || []).map((e) => `${e.ja || ''} ${e.zh || ''}`).join(' ');
    add({
      id: `learning:${r.id}`,
      type: r.kind === 'grammar' ? 'grammar' : 'vocab',
      title: r.reading ? `${r.lemma}（${r.reading}）` : r.lemma,
      text: clean([r.lemma, r.reading, r.meaning, (r.meanings || []).join(' '), r.sense, r.explanation, ex, (r.aliases || []).join(' '), (r.variants || []).join(' ')]),
      source: (r.sources || []).map((s) => s.title).join(' / ') || '',
      meta: { kind: r.kind, status: r.status, jlpt: r.jlpt || '', pos: r.pos || '' },
    });
  }

  // articles (whole) + each sentence
  for (const m of readJsonl(path.join(DATA, 'material'))) {
    add({
      id: `material:${m.id}`,
      type: 'article',
      title: m.title,
      text: clean([m.title, m.summary]),
      source: m.title,
      meta: { createdAt: m.createdAt || '' },
    });
    const sentences = m.text.split(/(?<=[。！？])|\n/).map((s) => s.trim()).filter(Boolean);
    sentences.forEach((s, i) => {
      add({
        id: `material:${m.id}#s${i + 1}`,
        type: 'sentence',
        title: `${m.title} · 第${i + 1}句`,
        text: clean([m.title, s]),
        source: m.title,
        meta: { articleId: m.id },
      });
    });
  }

  // study Q&A threads (thread + its messages)
  const threads = readJsonl(path.join(DATA, 'thread'));
  const byTid = {};
  for (const msg of readJsonl(path.join(DATA, 'message'))) {
    if (!msg.tid) continue;
    (byTid[msg.tid] ||= []).push(msg);
  }
  for (const t of threads) {
    const qa = (byTid[t.id] || [])
      .sort((a, b) => (a.at || '').localeCompare(b.at || ''))
      .map((m) => m.content || '')
      .join('\n');
    add({
      id: `thread:${t.id}`,
      type: 'thread',
      title: t.title || t.selection || '问答',
      text: trunc(clean([t.title, t.selection, t.target?.lemma, t.target?.meaning, t.target?.explanation, qa]), 2000),
      source: `文章 ${t.pid || ''} ${t.sentenceId || ''}`.trim(),
      meta: { pid: t.pid || '', sentenceId: t.sentenceId || '' },
    });
  }

  // quiz attempts — Monye's own output: what he answered, whether it was
  // right, the correct answer and the review. Each attempt is one item so a
  // search can surface his own mistakes and corrections. Linked back via
  // taskId + task title and the target learning-record ids.
  const VERDICT_ZH = { correct: '正确', partly_correct: '部分正确', uncertain: '不确定', needs_work: '需改进' };
  const tasks = readJsonl(path.join(DATA, 'task'));
  const taskById = new Map(tasks.filter((t) => t && t.id).map((t) => [t.id, t]));
  for (const a of readJsonl(path.join(DATA, 'attempt'))) {
    const rv = a.review || {};
    const task = taskById.get(a.taskId) || {};
    const tgts = a.targets || [];
    const lemmas = tgts.map((t) => t.lemma).filter(Boolean);
    const corrections = (rv.corrections || [])
      .map((c) => `${c.original || ''} → ${c.suggestion || ''}${c.reason ? `（${c.reason}）` : ''}`)
      .join('；');
    const targetVerdicts = (rv.targets || [])
      .map((t) => `${t.evidence || ''}：${t.verdict || ''}${t.reason ? `（${t.reason}）` : ''}`)
      .join('；');
    const verdict = rv.verdict || a.status || '';
    add({
      id: `attempt:${a.id}`,
      type: 'attempt',
      title: task.title ? `测验「${task.title}」· ${lemmas.join(' / ') || '输出'}` : `测验输出 · ${lemmas.join(' / ') || a.id}`,
      text: trunc(clean([
        task.instruction || '', task.title || '',
        lemmas.map((l, i) => { const t = tgts[i] || {}; return `${l}${t.reading ? `（${t.reading}）` : ''}${t.meaning ? ` ${t.meaning}` : ''}`; }).join(' '),
        `我的回答：${a.answer || ''}`,
        rv.revised_answer && rv.revised_answer !== a.answer ? `正确答案：${rv.revised_answer}` : '',
        `结果：${VERDICT_ZH[verdict] || verdict}`,
        rv.feedback ? `批改：${rv.feedback}` : '',
        rv.meaning_check ? `意思检查：${rv.meaning_check}` : '',
        corrections ? `纠正：${corrections}` : '',
        targetVerdicts ? `逐点：${targetVerdicts}` : '',
        rv.next_step ? `下次注意：${rv.next_step}` : '',
        a.error ? `错误：${a.error}` : '',
      ]), 2000),
      source: task.title ? `测验「${task.title}」· task ${a.taskId}` : `测验 task ${a.taskId}`,
      meta: {
        verdict, status: a.status || '', taskId: a.taskId || '',
        taskType: task.type || '', createdAt: a.createdAt || '',
        lemmas, recordIds: tgts.map((t) => t.recordId).filter(Boolean),
      },
    });
  }

  // kana memory-code notes (optional: skipped silently when the file is
  // absent — other learners will not have this note)
  if (fs.existsSync(KANA)) {
    add({
      id: 'note:kana-code',
      type: 'note',
      title: '假名记忆码',
      text: fs.readFileSync(KANA, 'utf-8'),
      source: 'japanese-kana-code-mnemonics.md',
      meta: {},
    });
  }
  return items;
}
