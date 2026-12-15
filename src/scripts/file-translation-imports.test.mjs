import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { parseSync, traverse } from "@babel/core";
import { walkFiles } from "./bundle-audit.mjs";

function extensionImports(file, code) {
  const directory = path.posix.dirname(file);
  const ast = parseSync(code, {
    filename: file,
    babelrc: false,
    configFile: false,
    browserslistConfigFile: false,
    parserOpts: {
      plugins: ["jsx", "typescript"],
      createImportExpressions: true,
    },
  });
  const violations = [];
  function check(source) {
    const specifier =
      source?.type === "TemplateLiteral" && !source.expressions.length
        ? source.quasis[0].value.cooked
        : source?.value;
    if (typeof specifier !== "string" || !specifier.startsWith(".")) return;
    const target = path.posix.join(directory, specifier.split(/[?#]/)[0]);
    if (/^src\/(?:libs\/storage(?:\.[jt]s)?$|apis(?:\/|$))/.test(target)) {
      violations.push(`${file}:${source.loc.start.line} imports ${specifier}`);
    }
  }

  const typeOnly = (node) =>
    node.importKind === "type" || node.exportKind === "type";
  traverse(ast, {
    "ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration"({ node }) {
      if (
        typeOnly(node) ||
        (node.specifiers?.length && node.specifiers.every(typeOnly))
      ) {
        return;
      }
      check(node.source);
    },
    ImportExpression({ node }) {
      check(node.source);
    },
    CallExpression({ node, scope }) {
      if (node.callee.name === "require" && !scope.hasBinding("require"))
        check(node.arguments[0]);
    },
  });
  return violations;
}

test("file translation web client leaves storage and translation APIs to the extension", async () => {
  // The extension backend shares src/fileTranslation with the web client.
  // Transitive dependencies are checked separately against the compiled bundle.
  const files = [
    "src/fileTranslate.js",
    "src/fileTranslation/client.js",
    "src/libs/fileTranslate.js",
    ...(await walkFiles("src/views/FileTranslate")).filter(
      (file) => /\.[jt]sx?$/.test(file) && !/\.(test|spec)\./.test(file)
    ),
  ];
  const violations = [];
  for (const file of files) {
    const code = await fs.readFile(file, "utf8");
    violations.push(...extensionImports(file.replaceAll("\\", "/"), code));
  }
  assert.deepEqual(
    violations,
    [],
    "Use the file translation bridge for extension services"
  );
});

test("reports direct extension imports with the source file and line", () => {
  const file = "src/views/FileTranslate/State.js";
  const code = `import { getSettingWithDefault } from "../../libs/storage";
    import "../../libs/./storage.js";
    export { apiTranslate } from "../../apis";
    export * from "../../apis/index.js";
    const api = import("../../apis/trans");
    const storage = require("../../libs/storage.js");
    import { type Result, apiTranslate } from "../../apis/index";
    import(\`../../apis/trans.js\`);
    import "../../libs/storage.ts";`;
  assert.deepEqual(extensionImports(file, code), [
    `${file}:1 imports ../../libs/storage`,
    `${file}:2 imports ../../libs/./storage.js`,
    `${file}:3 imports ../../apis`,
    `${file}:4 imports ../../apis/index.js`,
    `${file}:5 imports ../../apis/trans`,
    `${file}:6 imports ../../libs/storage.js`,
    `${file}:7 imports ../../apis/index`,
    `${file}:8 imports ../../apis/trans.js`,
    `${file}:9 imports ../../libs/storage.ts`,
  ]);
});

test("allows the bridge protocol, shared data and type-only references", () => {
  const code = `import { FILE_CHANNEL } from "./protocol";
    import { STOKEY_SETTING } from "../config/storage";
    import type { TranslationInput } from "../providers/contracts";
    export type { ApiResult } from "../apis";
    import { type Settings } from "../libs/storage";
    // import "../apis";
    const example = 'require("../libs/storage")';`;
  assert.deepEqual(extensionImports("src/fileTranslation/client.ts", code), []);
});
