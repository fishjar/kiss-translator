import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// Jest mocks the client. Check the actual production chunks after Webpack
// resolves aliases, including modules combined by scope hoisting.
const { chunks } = JSON.parse(
  await readFile("tmp/build-analysis/userscript-webpack.json", "utf8")
);

function includesWebdav(modules = []) {
  return modules.some(
    ({ name = "", modules }) =>
      name.replaceAll("\\", "/").includes("/node_modules/webdav/") ||
      includesWebdav(modules)
  );
}

for (const entry of ["kiss-translator.user", "options"]) {
  test(`${entry} bundles the WebDAV client`, () => {
    const chunk = chunks.find(({ names }) => names.includes(entry));
    assert.ok(chunk, `Missing userscript entry: ${entry}`);
    assert.ok(
      includesWebdav(chunk.modules),
      `Missing WebDAV client in ${entry}`
    );
  });
}
