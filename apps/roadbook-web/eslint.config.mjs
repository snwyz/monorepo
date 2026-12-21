import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";
import { boundaries } from "../../packages/config/eslint-boundaries.mjs";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  boundaries(["{app,components,domain,hooks}/**/*.{js,jsx,ts,tsx,mjs,mts}"]),
  globalIgnores([".next/**"]),
]);
