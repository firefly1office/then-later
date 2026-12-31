// Preload in the CLI child only. No outbound calls.
import { localReply } from './local-model.mjs'
globalThis.fetch = localReply
