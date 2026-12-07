import type { Todo } from './types.ts';

const CHECKED = '[x]';
const UNCHECKED = '[ ]';

/** Renders a single todo, e.g. `[x] buy milk`. */
export function formatTodo(todo: Todo): string {
  return `${todo.done ? CHECKED : UNCHECKED} ${todo.text}`;
}

/** Renders a whole list as numbered lines, e.g. `1. [ ] buy milk`. */
export function formatTodos(todos: readonly Todo[]): string {
  if (todos.length === 0) {
    return 'No todos yet.';
  }

  return todos.map((todo, index) => `${index + 1}. ${formatTodo(todo)}`).join('\n');
}

/** One-line progress summary, e.g. `2 of 3 done`. */
export function formatSummary(todos: readonly Todo[]): string {
  const done = todos.filter((todo) => todo.done).length;
  return `${done} of ${todos.length} done`;
}
