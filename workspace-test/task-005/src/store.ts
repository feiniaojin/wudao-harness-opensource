import type { Todo } from './types.ts';

/** Injected dependencies, mainly useful for deterministic tests. */
export interface TodoStoreOptions {
  /** Clock used for `createdAt`. Defaults to the real clock. */
  now?: () => Date;
  /** Id source. Defaults to a per-store `todo-<n>` counter. */
  idFactory?: () => string;
}

/**
 * An in-memory TODO list.
 *
 * Every todo handed out (by `add`, `toggle` or `list`) is a defensive copy, so
 * callers can never mutate the store's internal state by accident.
 */
export class TodoStore {
  private readonly todos: Todo[] = [];
  private readonly now: () => Date;
  private readonly idFactory: () => string;
  private seq = 0;

  constructor(options: TodoStoreOptions = {}) {
    this.now = options.now ?? (() => new Date());
    this.idFactory = options.idFactory ?? (() => `todo-${++this.seq}`);
  }

  /** Creates a todo from `text`. Throws when the text is empty. */
  add(text: string): Todo {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      throw new Error('Todo text cannot be empty');
    }

    const todo: Todo = {
      id: this.idFactory(),
      text: trimmed,
      done: false,
      createdAt: this.now(),
    };
    this.todos.push(todo);
    return { ...todo };
  }

  /** Flips `done` for the todo with `id`; returns the update, or `undefined` when unknown. */
  toggle(id: string): Todo | undefined {
    const index = this.todos.findIndex((todo) => todo.id === id);
    if (index === -1) {
      return undefined;
    }

    const updated: Todo = { ...this.todos[index]!, done: !this.todos[index]!.done };
    this.todos[index] = updated;
    return { ...updated };
  }

  /** Deletes the todo with `id`; returns whether anything was removed. */
  remove(id: string): boolean {
    const index = this.todos.findIndex((todo) => todo.id === id);
    if (index === -1) {
      return false;
    }

    this.todos.splice(index, 1);
    return true;
  }

  /** All todos, in insertion order. */
  list(): Todo[] {
    return this.todos.map((todo) => ({ ...todo }));
  }

  /** Removes every completed todo; returns how many were removed. */
  clearCompleted(): number {
    const before = this.todos.length;
    for (let i = this.todos.length - 1; i >= 0; i--) {
      if (this.todos[i]!.done) {
        this.todos.splice(i, 1);
      }
    }
    return before - this.todos.length;
  }
}
