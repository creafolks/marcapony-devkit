import { path } from '../path.js'
import { unwrap, type Transport } from '../transport.js'
import type {
  LibraryItemWrite,
  RequestOptions,
  WriteLibraryItemInput,
  WriteResult,
} from '../types/index.js'

export function libraryItemsResource(t: Transport) {
  return {
    /**
     * Sends a new version of one of the app's business library items in this
     * account: `await mp.libraryItems.write('price-list', { sourceJsx, sourceCss, inputs })`.
     *
     * `key` is an item declared under `libraryItems` in marcapony.json
     * without `component`, which the owner has applied in the account. The
     * platform lints the version, checks its inputs and compiles it once
     * before anything changes; a refusal leaves the item as it was:
     *
     * - `ValidationError` (422 `validation_failed`): the lint, the AST check
     *   or the inputs; `error.details` holds the finding;
     * - `LibraryCompileError` (422 `compile_failed`): the check compile;
     * - `IncompatibleInputsError` (422 `incompatible_inputs`): the version
     *   removes or retypes an input a placed section fills, or adds one
     *   without a default;
     * - `PackageItemError` (409 `package_item`): the item ships with the
     *   app's releases and is not written through this call;
     * - `NotFoundError`: the account holds no item with this key;
     * - `RateLimitError`: more than 10 writes per item or 60 per account in
     *   an hour.
     *
     * The version goes into the drafts of every section placed from the item;
     * the live site changes when the owner publishes. Sending the component
     * the item already holds changes nothing (`unchanged: true`). In test mode
     * the write is simulated.
     *
     * Server only, with the `library:write` permission, from the app's primary
     * environment. Pass an `idempotencyKey` to make a retried write safe.
     */
    write: (
      key: string,
      input: WriteLibraryItemInput,
      options?: RequestOptions,
    ): Promise<WriteResult<LibraryItemWrite>> =>
      t
        .request<{ data: WriteResult<LibraryItemWrite> }>({
          method: 'PUT',
          path: path`/library-items/${key}`,
          body: input,
          idempotencyKey: options?.idempotencyKey,
        })
        .then(unwrap),
  }
}

export type LibraryItemsResource = ReturnType<typeof libraryItemsResource>
