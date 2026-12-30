import { empty, draft, dispatch, uid, type Kind } from './core'
export function seed(now: number = Date.now(), volumeId = uid()) {
  let s = empty()
  const list = [
    [
      'Why volume totals can disagree',
      'Trading',
      `## What I checked

For the same ES contract and trading day, I added up each intraday series separately. Every interval gave the same total, even the one-minute bars.

| Data source | Volume |
|---|---:|
| Intraday bars  ·  1m, 5m, 30m, 1h | 737,362 |
| Time & sales | 737,362 |
| Daily bar | **1,925,420** |

> What does the daily bar include that the intraday series might miss? Including off-market trades didn’t change the total.`,
      105,
    ],
    [
      'Calendar spreads & the futures curve',
      'Trading',
      'A spread quotes the difference between futures prices for two delivery months.',
      0,
    ],
    [
      'ClickHouse: deduplicating market data',
      'Engineering',
      'How to handle repeated ticks? Preserve a unique event identifier before ingestion.',
      0,
    ],
    ['游泳笔记 · 自由泳换气节奏', 'Personal', '保持身体平衡，侧身换气。', 1],
    [
      'A better way to review old notes',
      'Ideas',
      'What if older ideas resurfaced a little at a time?',
      2,
    ],
    [
      'Understanding the order book',
      'Trading',
      'Price levels, depth and spread tell different stories.',
      3,
    ],
    [
      'My first backtest checklist',
      'Trading',
      'Two checks before I trust a signal. Verify session dates and fees.',
      6,
    ],
    [
      'Trading sessions and date boundaries',
      'Trading',
      'Session boundaries can differ from calendar days. Compare timestamps before aggregating.',
      9,
    ],
    ['Futures expiry', 'Trading', 'Check the exchange calendar.', 12],
    ['Idempotent jobs', 'Engineering', 'Use a stable key across retries.', 14],
    ['Postgres indexes', 'Engineering', 'Measure the plan before adding indexes.', 16],
    ['读书清单', 'Personal', '记忆与学习', 17],
    ['Local-first apps', 'Engineering', 'Keep changes in a durable outbox.', 18],
    ['Walking routes', 'Personal', 'The reservoir loop at sunrise.', 19],
    ['A reading journal', 'Ideas', 'Try one question per chapter.', 20],
  ] as const
  const ids = list.map((_, i) => i === 0 ? volumeId : uid())
  for (let i = list.length - 1; i >= 0; i--) {
    const [title, folder, body, days] = list[i]
    s = dispatch(
      s,
      {
        op: 'save',
        id: ids[i],
        v: 0,
        data: { ...draft(body, folder), title, tags: i ? [] : ['futures', 'data-quality'] },
        source: i ? 'Web' : 'Telegram',
        raw: i ? body : '一分钟和五分钟 K 线的成交量加总一致，但跟 daily bar 不一样。原因还没查明。',
        created: now - days * 86400000 - (i === 2 ? 72 * 60000 : 0),
      },
      now,
    )
  }
  s.notes[0].links.push(ids[7])
  s.notes[0].path = 'Trading/Market data/Why volume totals can disagree.md'
  s.notes[0].aliases = ['Daily bars vs. intraday totals', '成交量', 'include_off_market_trades']
  const make = (i: number, question: string, answer: string, type: Kind) => {
    s = dispatch(
      s,
      {
        op: 'card',
        id: uid(),
        v: 0,
        data: { question, answer, type, sources: [{ id: ids[i], v: 1, quote: list[i][2] }] },
      },
      now,
    )
  }
  make(1, 'What does a calendar spread measure?', list[1][2], 'Understanding')
  make(
    0,
    'Which volume totals agreed, and what was still unresolved?',
    'The 1-minute and 5-minute bars both matched time & sales. The daily total was higher, but the cause was still unknown.',
    'Recall',
  )
  make(2, 'How would you handle repeated ticks?', list[2][2], 'Application')
  make(3, '自由泳如何换气？', list[3][2], 'Recall')
  make(
    0,
    'How would you check intraday consistency?',
    'Compare the sum for each interval with time & sales.',
    'Transfer',
  )
  return s
}

export function demoSeed() {
  // A stable address lets people open the example directly in a fresh demo.
  const s = seed(Date.now(), '06fb51b6-f6e3-447e-99a0-4ccc8a8e0b18')
  const volume = s.notes[0]
  const suggest = (index: number, quote: string, reason: string) => {
    const other = s.notes[index]
    s.suggestions.push({
      a: volume.id,
      av: volume.v,
      b: other.id,
      bv: other.v,
      quotes: [quote, other.body],
      reason,
      proposal: other.body,
    })
  }
  suggest(
    2,
    'What does the daily bar include that the intraday series might miss?',
    'Repeated trades are one possible cause of inflated volume. This note describes a way to check for them.',
  )
  suggest(
    6,
    'For the same ES contract and trading day, I added up each intraday series separately.',
    'Both notes depend on matching trades to the right session date.',
  )
  suggest(
    8,
    'For the same ES contract and trading day, I added up each intraday series separately.',
    'The expiry calendar can help check which contract each data source covers.',
  )
  return s
}
