// node core/cli.ts: print this machine's Claude usage as JSON.
import { Collector } from "./src/index.ts"
import { nodeHost } from "./src/node-host.ts"

const usage = await new Collector(nodeHost()).collect()
console.log(JSON.stringify(usage, null, 2))
