import { formatSummary, formatTodos } from './format.ts';
import { TodoStore } from './store.ts';

const store = new TodoStore();

const milk = store.add('Buy milk');
store.add('Walk the dog');
const ship = store.add('Ship the TODO app');

store.toggle(milk.id);
store.toggle(ship.id);

console.log('--- after adding three todos and toggling two ---');
console.log(formatTodos(store.list()));
console.log(formatSummary(store.list()));

store.remove(milk.id);
console.log('\n--- after removing "Buy milk" ---');
console.log(formatTodos(store.list()));

const cleared = store.clearCompleted();
console.log(`\n--- after clearCompleted() removed ${cleared} todo(s) ---`);
console.log(formatTodos(store.list()));
console.log(formatSummary(store.list()));
