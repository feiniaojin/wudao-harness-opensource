import { beforeEach, describe, expect, it } from 'vitest';
import { TodoStore } from '../src/store.ts';

describe('TodoStore', () => {
  let store: TodoStore;

  beforeEach(() => {
    store = new TodoStore();
  });

  it('starts empty', () => {
    expect(store.list()).toEqual([]);
  });

  it('add() returns a todo with id, trimmed text, done=false and createdAt', () => {
    const before = Date.now();
    const todo = store.add('  buy milk  ');
    const after = Date.now();

    expect(todo.id).toBeTruthy();
    expect(typeof todo.id).toBe('string');
    expect(todo.text).toBe('buy milk');
    expect(todo.done).toBe(false);
    expect(todo.createdAt).toBeInstanceOf(Date);
    expect(todo.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    expect(todo.createdAt.getTime()).toBeLessThanOrEqual(after);
  });

  it('add() gives every todo a distinct id', () => {
    const ids = [store.add('a').id, store.add('b').id, store.add('c').id];
    expect(new Set(ids).size).toBe(3);
  });

  it('add() rejects empty and whitespace-only text', () => {
    expect(() => store.add('')).toThrow(/empty/i);
    expect(() => store.add('   ')).toThrow(/empty/i);
    expect(store.list()).toHaveLength(0);
  });

  it('list() preserves insertion order', () => {
    store.add('first');
    store.add('second');
    store.add('third');
    expect(store.list().map((t) => t.text)).toEqual(['first', 'second', 'third']);
  });

  it('list() returns a copy so callers cannot corrupt the store', () => {
    store.add('a');
    const snapshot = store.list();
    snapshot.push({ id: 'x', text: 'injected', done: false, createdAt: new Date() });
    snapshot[0]!.text = 'mutated';

    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]!.text).toBe('a');
  });

  it('toggle() flips done and returns the updated todo', () => {
    const todo = store.add('walk the dog');

    const done = store.toggle(todo.id);
    expect(done?.done).toBe(true);
    expect(store.list()[0]!.done).toBe(true);
    expect(store.list()[0]!.text).toBe('walk the dog');

    const undone = store.toggle(todo.id);
    expect(undone?.done).toBe(false);
    expect(store.list()[0]!.done).toBe(false);
  });

  it('toggle() returns undefined for an unknown id and changes nothing', () => {
    store.add('a');
    expect(store.toggle('nope')).toBeUndefined();
    expect(store.list()[0]!.done).toBe(false);
  });

  it('remove() deletes the todo and returns true', () => {
    const keep = store.add('keep');
    const drop = store.add('drop');

    expect(store.remove(drop.id)).toBe(true);
    expect(store.list().map((t) => t.id)).toEqual([keep.id]);
  });

  it('remove() returns false for an unknown id', () => {
    store.add('a');
    expect(store.remove('nope')).toBe(false);
    expect(store.list()).toHaveLength(1);
  });

  it('clearCompleted() removes only completed todos and returns the count', () => {
    const a = store.add('a');
    store.add('b');
    const c = store.add('c');
    store.toggle(a.id);
    store.toggle(c.id);

    expect(store.clearCompleted()).toBe(2);
    expect(store.list().map((t) => t.text)).toEqual(['b']);
  });

  it('clearCompleted() returns 0 when nothing is completed', () => {
    store.add('a');
    expect(store.clearCompleted()).toBe(0);
    expect(store.list()).toHaveLength(1);
  });

  it('supports an injected clock and id factory for deterministic tests', () => {
    const fixed = new Date('2024-01-01T00:00:00.000Z');
    let n = 0;
    const store = new TodoStore({ now: () => fixed, idFactory: () => `id-${++n}` });

    const first = store.add('a');
    const second = store.add('b');

    expect(first.id).toBe('id-1');
    expect(second.id).toBe('id-2');
    expect(first.createdAt).toBe(fixed);
  });

  it('keeps separate stores isolated', () => {
    const other = new TodoStore();
    store.add('mine');
    expect(other.list()).toEqual([]);
  });
});
