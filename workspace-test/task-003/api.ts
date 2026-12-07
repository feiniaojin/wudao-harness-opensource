import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { pathToFileURL } from 'node:url';

export interface User {
  id: number;
  name: string;
  email: string;
}

/** Deliberately loose: good enough to reject `not-an-email` without false negatives. */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function seedUsers(): User[] {
  return [
    { id: 1, name: 'Alice', email: 'alice@example.com' },
    { id: 2, name: 'Bob', email: 'bob@example.com' },
    { id: 3, name: 'Carol', email: 'carol@example.com' },
  ];
}

/**
 * In-memory store. Always the same array instance — it is mutated in place so
 * live ESM bindings and any held references stay valid.
 */
export const users: User[] = seedUsers();

/** Restore the store to its seeded state. Mainly a test hook. */
export function resetUsers(): void {
  users.length = 0;
  users.push(...seedUsers());
}

function nextId(): number {
  return users.reduce((max, user) => Math.max(max, user.id), 0) + 1;
}

type ParseResult =
  | { ok: true; value: { name: string; email: string } }
  | { ok: false; error: string };

function parseNewUser(body: unknown): ParseResult {
  if (typeof body !== 'object' || body === null) {
    return { ok: false, error: 'Request body must be a JSON object' };
  }

  const { name, email } = body as Record<string, unknown>;

  if (typeof name !== 'string' || name.trim() === '') {
    return { ok: false, error: '`name` is required and must be a non-empty string' };
  }
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    return { ok: false, error: '`email` is required and must be a valid email address' };
  }

  return { ok: true, value: { name: name.trim(), email: email.trim() } };
}

export function createApp(): Express {
  const app = express();

  app.use(express.json());

  app.get('/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.get('/users', (_req: Request, res: Response) => {
    res.json(users);
  });

  app.post('/users', (req: Request, res: Response) => {
    const parsed = parseNewUser(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const { name, email } = parsed.value;
    if (users.some((user) => user.email === email)) {
      res.status(409).json({ error: `A user with email "${email}" already exists` });
      return;
    }

    const user: User = { id: nextId(), name, email };
    users.push(user);
    res.status(201).json(user);
  });

  // Unmapped route -> JSON 404 rather than Express's default HTML page.
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // A malformed JSON body reaches here as a SyntaxError thrown by express.json().
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof err === 'object' &&
      err !== null &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 500;

    const message =
      status >= 500 ? 'Internal server error' : err instanceof Error ? err.message : 'Bad request';

    res.status(status).json({ error: message });
  });

  return app;
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const port = Number(process.env.PORT ?? 3000);
  createApp().listen(port, () => {
    console.log(`API listening on http://localhost:${port}`);
  });
}
