// Copies the popup's static files beside the bundle.
import { copyFileSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, "..", "dist")
mkdirSync(out, { recursive: true })
for (const name of ["index.html", "style.css"]) copyFileSync(join(here, name), join(out, name))
