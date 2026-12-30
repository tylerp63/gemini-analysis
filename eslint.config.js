const rawPlugin = require("@firebase/eslint-plugin-security-rules");
const firebaseRulesPlugin = rawPlugin.default || rawPlugin;

module.exports = [
  {
    ignores: ["dist/**/*", "node_modules/**/*", "frontend/**/*", "src/**/*", "server.js"],
  },
  firebaseRulesPlugin.configs["flat/recommended"],
];
