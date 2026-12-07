// engine/protocol/blocks —— wire 的叶子类型族：附件块（image/file）与 persona
// 定义（P5 T5.2 自 web protocol-wire.ts 整体迁入，纯搬家）。之所以独立成叶：
// core.ts（op/帧）与 wire.ts（连接面）都引用这些形状——放叶子文件让
// protocol 包内部依赖保持无环（core ← wire 单向；原 web 侧 core↔wire 的
// type-only 环随本次搬家拆除，depcruise no-circular 基线只降不升）。
// ---------------------------------------------------------------------------
// M79 §4 — the attachment ops (PROTOCOL "attachmentSave" / "attachmentGet")
// and the submit envelope's optional images field. TYPES ONLY in M79: the
// composer/history rendering that uses them lands in M79b (web 展示层).
// ---------------------------------------------------------------------------

/** The durable image pointer (the ONLY image shape on the wire — never
 *  bytes on a session payload; base64 crosses ONLY inside attachmentSave's
 *  inputs and attachmentGet's reply). */
export interface ImageAttachmentRefWire {
  readonly kind: "image";
  readonly attachmentId: string;
  readonly mediaType: string;
  readonly byteLength: number;
}

/** One image riding a user turn (submit envelope / history entries). */
export interface ImageBlockWire {
  readonly kind: "image";
  readonly ref: ImageAttachmentRefWire;
}

/** attachmentSave's reply: refs in input order. */
export type AttachmentSaveResult = readonly ImageAttachmentRefWire[];

/** attachmentGet's reply: the stored bytes, base64 again. */
export interface AttachmentGetResult {
  readonly data: string;
  readonly mediaType: string;
}

/** ω99-55 — the file lane's wire shapes: one content-addressed file block
 *  (the ONLY file form on a session payload — bytes never ride; base64
 *  crosses ONLY inside fileSave's inputs). */
export interface FileBlockWire {
  readonly kind: "file";
  readonly name: string;
  readonly bytes: number;
  readonly attachmentId: string;
}

/** fileSave's reply: blocks in input order. */
export type FileSaveResult = readonly FileBlockWire[];

// ---------------------------------------------------------------------------
// persona-settings T5 — the persona ops (PROTOCOL "personaList" /
// "personaGet" / "personaSave" / "personaDelete"). The shapes mirror the
// providers package's persona types (packages/providers/src/persona/types.ts
// — the web package never imports it; protocol.ts is its only server
// knowledge, so the structural mirror lives here).
// ---------------------------------------------------------------------------

/** The three wire protocols a persona can carry per-layer overlays for —
 *  the registry key space (mirror of providers ProtocolId). */
export type PersonaProtocolId = "openai-chat" | "anthropic" | "responses";

/** One persona definition (mirror of providers PersonaDefinition). The
 *  server re-validates on save — this type is the WIRE shape, not a
 *  client-side guarantee. */
export interface PersonaDefinition {
  readonly id: string;
  readonly displayName: string;
  readonly source: {
    readonly kind: "workspace-source" | "external-research";
    readonly provenance: string;
    readonly pinnedVersion: string;
  };
  readonly defaultLayers?: { readonly headers?: boolean; readonly body?: boolean; readonly prompt?: boolean };
  readonly headers: Readonly<Partial<Record<PersonaProtocolId, Readonly<Record<string, string>>>>>;
  readonly body?: Readonly<Partial<Record<PersonaProtocolId, Readonly<Record<string, unknown>>>>>;
  readonly prompt?: {
    readonly system?: { readonly mode: "snapshot" | "prefix"; readonly text: string };
    readonly toolNameMap?: Readonly<Record<string, string>>;
  };
  readonly confidence?: "byte-verified" | "community-reverse-engineered";
}

/** One personaList row. `layers` is a display label of the persona's active
 *  layers (e.g. "headers+body" / "all"); `editable` is source === "global"
 *  — builtin and workspace personas are read-only in the settings tab. */
export interface PersonaSummary {
  readonly id: string;
  readonly displayName?: string;
  readonly source: "builtin" | "global" | "workspace";
  readonly layers: string;
  readonly editable: boolean;
}

/** personaList's reply. */
export interface PersonaListResult {
  readonly personas: readonly PersonaSummary[];
}

/** personaGet's reply (the full definition; an unknown id rejects). */
export interface PersonaGetResult {
  readonly definition: PersonaDefinition;
}

/** personaSave's reply: success, or the server's per-field error list —
 *  field-path prefixed (e.g. `headers.anthropic.user-agent: unknown
 *  template slot {{foo}}`), which the form matches back to its rows. */
export type PersonaSaveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: readonly string[] };

/** personaDelete's reply: success, or the reference inventory when the
 *  persona is still bound (providers bound to it + the global-default
 *  flag) — the confirm card's reference list; the second call with
 *  `{ id, unbind: true }` clears the bindings and lands. */
export type PersonaDeleteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly references: { readonly providers: readonly string[]; readonly isGlobalDefault: boolean } };
