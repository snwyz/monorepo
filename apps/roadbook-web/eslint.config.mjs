import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";
import { boundaries } from "../../packages/config/eslint-boundaries.mjs";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  boundaries(["{app,components,domain,hooks}/**/*.{js,jsx,ts,tsx,mjs,mts}"]),
  {
    files: ["**/*.{jsx,tsx}"],
    ignores: ["components/ui/native-dialog.tsx"],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "JSXOpeningElement[name.name='dialog']",
        message: "请使用 NativeDialog，统一容器焦点样式并保留控件的键盘焦点。",
      }],
    },
  },
  globalIgnores([".next/**"]),
]);
