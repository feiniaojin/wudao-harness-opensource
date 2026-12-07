import { describe, expect, it } from 'vitest';
import { formatSummary, formatTodo, formatTodos } from '../src/format.ts';
import type { Todo } from '../src/types.ts';

const todo = (id: string, text: string, done = false): Todo => ({
  id,
  text,
  done,
  createdAt: new Date('2024-01-01T00:00:00.000Z'),
});

describe('formatTodo', () => {
  it('renders an unfinished todo with an empty checkbox', () => {
    expect(formatTodo(todo('1', 'buy milk'))).toBe('[ ] buy milk');
  });

  it('renders a finished todo with a checked checkbox', () => {
    expect(formatTodo(todo('1', 'buy milk', true))).toBe('[x] buy milk');
  });
});

describe('formatTodos', () => {
  it('returns a placeholder for an empty list', () => {
    expect(formatTodos([])).toBe('No todos yet.');
  });

  it('renders a single todo with a 1-based number', () => {
    expect(formatTodos([todo('1', 'buy milk')])).toBe('1. [ ] buy milk');
  });

  it('renders every todo on its own line', () => {
    const list = [todo('1', 'buy milk'), todo('2', 'walk dog', true), todo('3', 'write code')];

    expect(formatTodos(list)).toBe(
      ['1. [ ] buy milk', '2. [x] walk dog', '3. [ ] write code'].join('\n'),
    );
  });

  it('does not mutate the input list', () => {
    const list = [todo('1', 'a'), todo('2', 'b', true)];
    const copy = structuredClone(list);

    formatTodos(list);

    expect(list).toEqual(copy);
  });
});

describe('formatSummary', () => {
  it('reports counts for an empty list', () => {
    expect(formatSummary([])).toBe('0 of 0 done');
  });

  it('reports completed and total counts', () => {
    const list = [todo('1', 'a', true), todo('2', 'b'), todo('3', 'c', true)];
    expect(formatSummary(list)).toBe('2 of 3 done');
  });
});
