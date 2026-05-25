import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { generateAstCallGraph } from "../src/generator.js";

test("generates class methods and call graph for a Kotlin Fragment", async () => {
  const source = await readFile(new URL("../examples/UserFragment.kt", import.meta.url), "utf8");
  const result = generateAstCallGraph(source, "UserFragment.kt");

  assert.equal(result.file.language, "kotlin");
  assert.equal(result.classes[0].name, "UserFragment");

  const methodNames = result.classes[0].methods.map((method) => method.name);
  assert.ok(methodNames.includes("onViewCreated"));
  assert.ok(methodNames.includes("observeViewModel"));

  const edges = result.callGraph.map((edge) => `${edge.from}->${edge.to}`);
  assert.ok(edges.includes("UserFragment.onViewCreated->setupRecyclerView"));
  assert.ok(edges.includes("UserFragment.onViewCreated->observeViewModel"));
  assert.ok(edges.includes("UserFragment.observeViewModel->adapter.submitList"));
});
