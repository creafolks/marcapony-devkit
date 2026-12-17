/**
 * One input of a library item, in the library item input format (the same as
 * a packaged component's `inputs.json`). `key` is what the component reads,
 * `type` the editor field (`text`, `textarea`, `image`, `color`, `dropdown`,
 * `group`, `collection` and the rest), and `value` the default a placed
 * section starts with. The platform checks every type and its fields; the
 * other fields pass through as written.
 */
export interface LibraryItemInput {
  key: string
  type: string
  label?: string
  /** The label per interface language, such as `{ tr: 'Başlık', en: 'Title' }`. */
  labels?: Record<string, string>
  /** The default value. A new input in a later version needs one. */
  value?: string
  options?: Array<{ label: string; labels?: Record<string, string>; value: string }>
  [field: string]: unknown
}

/** A new version of one of the app's business library items. */
export interface WriteLibraryItemInput {
  /** The component's JSX, at most 200 KB. */
  sourceJsx: string
  /** Its styles, at most 100 KB. Default empty. */
  sourceCss?: string
  /** Its typed inputs, at most 50, with unique keys. */
  inputs: LibraryItemInput[]
  /**
   * Input values for the library thumbnail and the check compile; each key is
   * one of `inputs`. Without it the input defaults are used.
   */
  previewInputs?: Record<string, unknown> | null
}

/** A placed section that did not compile with this version and keeps the previous one. */
export interface FailedPlacement {
  sectionId: string
  pageId: string
  message: string
}

/**
 * What a write ended with. The version went into the drafts of every section
 * placed from the item; the live site changes when the owner publishes.
 */
export interface LibraryItemWrite {
  /** The library item's id. */
  id: string
  key: string
  /** The item's version after the write. */
  version: number
  /** `update_failed` when a placed section did not compile and kept the previous version. */
  state: 'ready' | 'update_failed'
  /** The item already held this exact component; nothing was written. */
  unchanged: boolean
  /** Placed sections whose drafts got the version. */
  sectionsUpdated: number
  failedPlacements: FailedPlacement[]
  /**
   * True when the app wrote in test mode. The version is real and reached
   * the drafts, but it never goes live on its own, and the dashboard marks
   * the item until a live-mode write replaces it.
   */
  testMode?: boolean
}

/** An input a placed section fills that the refused version removes or changes. */
export interface IncompatibleInput {
  sectionId: string
  /** `key`, or `key.field` for a group column. */
  input: string
  reason: 'removed' | 'retyped' | 'option_removed'
}

/**
 * The findings a refused version carries in `error.details`. Which fields are
 * present depends on the check that refused it.
 */
export interface LibraryItemDiagnostics {
  /** The custom-code lint's finding. */
  lint?: string
  /** What the component uses that a site component may not (`dangerous-html`, `css-import`). */
  ast?: string[]
  /** The input check's finding. */
  inputs?: string
  /** A template feature the account's site does not offer yet. */
  templateFeature?: unknown
  /** The compile's message. */
  compile?: string
  /** The compiler's diagnostics, when it gave any. */
  diagnostics?: unknown
  /** Inputs placed sections fill that the version removes or retypes. */
  incompatible?: IncompatibleInput[]
  /** New inputs that have no default `value`. */
  withoutDefault?: string[]
}
