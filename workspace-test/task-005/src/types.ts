/** A single TODO item. */
export interface Todo {
  /** Stable, store-generated identifier. */
  id: string;
  /** Human readable description (never empty, always trimmed). */
  text: string;
  /** Whether the item has been completed. */
  done: boolean;
  /** Creation timestamp. */
  createdAt: Date;
}
