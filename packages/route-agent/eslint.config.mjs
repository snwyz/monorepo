import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(
  new URL("../../apps/roadbook-web/package.json", import.meta.url),
);
const loaded = require("eslint-config-next/typescript");
const configurations = loaded.default ?? loaded;
export default configurations.map((configuration) => ({
  ...configuration,
  basePath: fileURLToPath(new URL("./", import.meta.url)),
}));
