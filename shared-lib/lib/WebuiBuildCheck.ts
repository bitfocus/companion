/**
 * The webui sends its build in the tRPC `connectionParams`, so the server can reject calls from a webui built for a
 * different version of Companion (eg a tab left open across an upgrade) rather than run them against a changed api.
 */

/** The `connectionParams` key holding the webui's build */
export const WEBUI_BUILD_PARAM = 'webuiBuild'

/** Sent in place of a build by a dev (vite) webui, which skips the check */
export const WEBUI_BUILD_DEV = 'dev'

/** The message of the error the server rejects calls from an outdated webui with */
export const WEBUI_OUTDATED_MESSAGE = 'Companion has been updated, this page needs to be reloaded'
