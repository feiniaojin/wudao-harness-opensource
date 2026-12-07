import { test } from 'node:test';
import assert from 'node:assert/strict';

import { greet } from './hello.ts';

test('greet 返回中文问候语', () => {
  assert.equal(greet('小明'), '你好，小明！');
});

test('greet 会插入传入的名字', () => {
  assert.equal(greet('World'), '你好，World！');
});

test('greet 对空字符串也返回完整格式', () => {
  assert.equal(greet(''), '你好，！');
});
