// A bot's local write token lives outside its home: the SHA-256 of the issued token is the only thing
// verification reads, and the token copy a local session presents sits beside it. Both files are
// owner-only, so neither a bot's own tools nor another user can mint or rewrite a token.
export const BOT_LOCAL_TOKENS_FOLDER = 'bot-local-tokens'

/** The hash file `orca bot local-token issue` writes; it alone decides which token works. */
export const BOT_LOCAL_TOKEN_HASH_SUFFIX = '.sha256'

/** The token copy `orca bot local-token issue` prints the path of. */
export const BOT_LOCAL_TOKEN_FILE_SUFFIX = '.token'

/** Names the token file to read; nothing else on disk is read as a bot's local token. */
export const ORCA_BOT_LOCAL_TOKEN_FILE_ENV = 'ORCA_BOT_LOCAL_TOKEN_FILE'

/** The methods that mint or end a bot's local token. Their caller session is verified, so a bot's own
 *  CLI can never issue or revoke one, and no client may drop its session id to pass as the owner. */
export const BOT_LOCAL_TOKEN_METHOD_NAMES = [
  'bots.localToken.issue',
  'bots.localToken.revoke'
] as const

const fileNameOf = (botId: string, suffix: string): string =>
  `${encodeURIComponent(botId)}${suffix}`

export const botLocalTokenHashFileName = (botId: string): string =>
  fileNameOf(botId, BOT_LOCAL_TOKEN_HASH_SUFFIX)

export const botLocalTokenFileName = (botId: string): string =>
  fileNameOf(botId, BOT_LOCAL_TOKEN_FILE_SUFFIX)

/** A token this computer never issued, or one already revoked: issue a new one, don't guess. */
export const BOT_LOCAL_TOKEN_UNKNOWN = `That bot token is not the current local token of any bot on this computer, or it was revoked. On the computer that runs Orca, run \`orca bot local-token issue --bot <name>\`, point ${ORCA_BOT_LOCAL_TOKEN_FILE_ENV} at the file it prints, and try again.`
