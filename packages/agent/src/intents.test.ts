import { describe, expect, it } from 'vitest';

import {
  classifyBoundChildResourceContextRequest,
  classifyChildResourceContextRequest,
  classifyGrowthJournalContextRequest,
} from './intents.js';

describe('growth journal context request classifier', () => {
  it.each([
    ['小蛮最近喜欢什么？', { filter: 'interest', limit: 5 }],
    ['小蛮近期的兴趣偏好怎么样？', { filter: 'interest', limit: 5 }],
    ['小蛮最近作息怎么样？', { filter: 'routine', limit: 5 }],
    ['宝宝最近的睡眠情况如何？', { filter: 'routine', limit: 5 }],
    ['小蛮最近睡得怎么样？', { filter: 'routine', limit: 5 }],
    ['上次成长日志记录了什么？', { filter: 'all', limit: 1 }],
    ['最近一次的兴趣记录是什么？', { filter: 'interest', limit: 1 }],
    ['她最近的兴趣和作息有什么变化？', { filter: 'all', limit: 5 }],
    ['回顾成长日志里的阶段记录', { filter: 'all', limit: 5 }],
  ] as const)('classifies an explicit read-only timeline question: %s', (text, expected) => {
    expect(classifyGrowthJournalContextRequest(text)).toEqual(expected);
  });

  it.each([
    '小蛮喜欢拼图',
    '记录一下小蛮最近喜欢拼图',
    '把作息修改为晚上九点睡',
    '删除上次成长日志',
    '推荐一些适合她兴趣的活动',
    '宝宝最近发育正常吗？',
    '最近睡眠不好应该怎么办？',
    '上次体检报告怎么样？',
    'ASQ 报告记录了什么？',
    '上传一份睡眠记录 PDF',
    '小蛮最近玩具玩的怎么样？',
    '最近读过哪些绘本？',
    '宝宝呼吸困难，最近睡眠情况如何？',
  ])('does not read the timeline for an excluded request: %s', (text) => {
    expect(classifyGrowthJournalContextRequest(text)).toBeUndefined();
  });
});

describe('child resource context request classifier', () => {
  it.each([
    [
      '这套积木目前掌握到什么阶段？',
      { intent: 'toy_progress', scope: 'toy', selector: 'specific' },
    ],
    ['宝宝的拼图完成情况怎么样？', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['最近玩过哪些玩具？', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['小蛮最近玩具玩的怎么样', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['小蛮最近玩具玩的怎样', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['小蛮最近玩具玩的如何？', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['小蛮最近玩具玩的好不好？', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['小蛮最近玩玩具怎么样？', { intent: 'toy_progress', scope: 'toy', selector: 'recent' }],
    ['最近读过哪些绘本？', { intent: 'book_reading', scope: 'book', selector: 'recent' }],
    ['最近给宝宝讲过哪些绘本？', { intent: 'book_reading', scope: 'book', selector: 'recent' }],
    [
      '这本书她目前理解到什么程度？',
      { intent: 'book_comprehension', scope: 'book', selector: 'comprehension' },
    ],
    [
      '小蛮最近的拼图能力有什么进步？',
      { intent: 'toy_progress', scope: 'toy', selector: 'recent' },
    ],
    ['小蛮最近读绘本有什么变化？', { intent: 'book_reading', scope: 'book', selector: 'recent' }],
    [
      '最近玩具和图书方面有什么成长？',
      { intent: 'mixed_progress', scope: 'both', selector: 'recent' },
    ],
    [
      '宝宝记住这本书了吗？',
      { intent: 'book_comprehension', scope: 'book', selector: 'comprehension' },
    ],
    [
      '结合最近的玩具和阅读记录，建议接下来重点观察什么？',
      { intent: 'mixed_progress', scope: 'both', selector: 'recent' },
    ],
    ['小蛮有哪些书和玩具？', { intent: 'mixed_inventory', scope: 'both', selector: 'inventory' }],
    ['小蛮有什么书和玩具？', { intent: 'mixed_inventory', scope: 'both', selector: 'inventory' }],
    ['家里有哪些玩具？', { intent: 'toy_inventory', scope: 'toy', selector: 'inventory' }],
    ['家里有什么玩具？', { intent: 'toy_inventory', scope: 'toy', selector: 'inventory' }],
    ['有哪些绘本？', { intent: 'book_inventory', scope: 'book', selector: 'inventory' }],
    ['家里有什么绘本？', { intent: 'book_inventory', scope: 'book', selector: 'inventory' }],
    ['列出已保存图书', { intent: 'book_inventory', scope: 'book', selector: 'inventory' }],
    ['查看玩具清单', { intent: 'toy_inventory', scope: 'toy', selector: 'inventory' }],
  ] as const)('classifies an explicit family-history question: %s', (text, expected) => {
    expect(classifyChildResourceContextRequest(text)).toEqual(expected);
  });

  it.each([
    '推荐一些适合两岁宝宝的绘本',
    '最近应该买什么玩具？',
    '这个拼图能培养什么能力？',
    '如何通过绘本提升宝宝的语言能力？',
    '如何通过拼图促进宝宝的能力成长？',
    '这个玩具怎么玩？',
    '这本书讲了什么？',
    '这个玩具有什么作用？',
    '我保存了这个玩具',
    '帮我保存这本图书',
    '列出适合两岁宝宝购买的绘本',
    '有哪些适合两岁宝宝的绘本？',
    '家里有什么绘本适合送人？',
    '有什么玩具值得买？',
    '最近玩具市场怎么样？',
    '最近玩具市场怎样？',
    '这款玩具玩的市场反馈怎么样？',
    '宝宝最近玩了这个玩具',
    '宝宝最近读完了这本书',
    '记录一下宝宝今天读完了这本书',
    '记录宝宝今天读完了这本书',
    '请记住宝宝已经读完了这本书',
    '删除这本绘本的阅读记录',
    '把拼图的掌握阶段更正为已完成',
    '拼图不是已完成，是正在尝试，请帮我改一下',
    '可以把这本书设为读完吗？',
    '上传这本书的阅读报告 PDF',
    '宝宝呼吸困难，顺便告诉我最近玩过哪些玩具？',
  ])('does not load family resource history for an excluded request: %s', (text) => {
    expect(classifyChildResourceContextRequest(text)).toBeUndefined();
  });
});

describe('bound child resource context request classifier', () => {
  it.each([
    ['这个玩具现在怎么样？', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['这个玩具现在怎样？', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['分析它目前的进展', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    [
      '这本书她目前理解到什么程度？',
      'book',
      { intent: 'book_comprehension', scope: 'book', selector: 'comprehension' },
    ],
    [
      '回顾一下它的阅读情况',
      'book',
      { intent: 'book_reading', scope: 'book', selector: 'specific' },
    ],
    ['最近有什么变化？', 'book', { intent: 'book_reading', scope: 'book', selector: 'specific' }],
    ['分析一下', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['最近进展怎么样？', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['最近进展怎样？', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['目前是什么阶段？', 'book', { intent: 'book_reading', scope: 'book', selector: 'specific' }],
    ['为什么呢？', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['那为什么这么判断？', 'book', { intent: 'book_reading', scope: 'book', selector: 'specific' }],
    ['请展开讲讲', 'toy', { intent: 'toy_progress', scope: 'toy', selector: 'specific' }],
    ['详细解释一下', 'book', { intent: 'book_reading', scope: 'book', selector: 'specific' }],
  ] as const)('classifies an exact %s reference', (text, kind, expected) => {
    expect(classifyBoundChildResourceContextRequest(text, kind)).toEqual(expected);
  });

  it.each([
    ['今天天气怎么样？', 'toy'],
    ['今天出去玩吗？', 'toy'],
    ['推荐几个类似玩具', 'toy'],
    ['把这个玩具标记为已掌握', 'toy'],
    ['删除这本书', 'book'],
    ['这本书理解得怎么样？', 'toy'],
    ['这个玩具完成得怎么样？', 'book'],
    ['最近睡眠情况如何？', 'toy'],
    ['疫苗记录', 'toy'],
    ['家庭历史', 'toy'],
    ['作业完成了吗？', 'toy'],
    ['今天情况如何？', 'toy'],
    ['分析一下它的作息变化', 'toy'],
    ['回顾它的疫苗记录', 'toy'],
    ['它的家庭历史有什么变化', 'toy'],
    ['为什么宝宝咳嗽？', 'toy'],
    ['为什么并帮我记录这个玩具', 'toy'],
    ['详细解释一下并删除这本书', 'book'],
  ] as const)('does not use a bound target for %s', (text, kind) => {
    expect(classifyBoundChildResourceContextRequest(text, kind)).toBeUndefined();
  });

  it('does not resolve a pronoun without an explicit target', () => {
    expect(classifyChildResourceContextRequest('分析它目前的进展')).toBeUndefined();
  });
});
