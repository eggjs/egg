import { test, expect } from 'vite-plus/test';

import { formatLocale, parseProperties } from '../src/utils.ts';

test('formatLocale', () => {
  expect(formatLocale('en_US')).toBe('en-us');
  expect(formatLocale('zh_CN')).toBe('zh-cn');
  expect(formatLocale('zh-CN')).toBe('zh-cn');
  expect(formatLocale('zh_Hans_CN')).toBe('zh-hans-cn');
  expect(formatLocale('zh-Hant-CN')).toBe('zh-hant-cn');
});

test('parseProperties', () => {
  const content = [
    '\uFEFF; comment',
    '  # comment',
    '',
    'Email = 邮箱',
    'user.name=名字',
    'Hello World = 你好 %s, {0}',
    'link = https://eggjs.org/?a=b',
    'comment = text ; comment',
    'escaped = a\\; b\\# c\\\\ d\\n',
    'double = " a; b\\n"',
    "single = ' a# b '",
    "apostrophe = It's ok",
    'enabled = true',
    'empty =',
    'no value',
    '= no key',
    '[orders]',
    'title = 订单',
    '["a.b"]',
    'title = 标题',
  ];
  const expected = {
    Email: '邮箱',
    'user.name': '名字',
    'Hello World': '你好 %s, {0}',
    link: 'https://eggjs.org/?a=b',
    comment: 'text',
    escaped: 'a; b# c\\ d\\n',
    double: ' a; b\n',
    single: ' a# b ',
    apostrophe: "It's ok",
    enabled: 'true',
    empty: '',
    'orders.title': '订单',
    'a.b.title': '标题',
  };
  expect(parseProperties(content.join('\n'))).toEqual(expected);
  expect(parseProperties(content.join('\r\n'))).toEqual(expected);
});
