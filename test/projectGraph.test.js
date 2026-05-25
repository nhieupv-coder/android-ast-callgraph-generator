import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { generateAstCallGraph } from "../src/generator.js";
import { buildRelatedCallGraph } from "../src/projectGraph.js";

const exampleDir = new URL("../examples/", import.meta.url);

test("builds related call graph from a Fragment into project classes", async () => {
  const files = ["UserFragment.kt", "UserViewModel.kt", "UserAdapter.kt", "UserRepository.kt"];
  const analyses = [];

  for (const file of files) {
    const source = await readFile(new URL(file, exampleDir), "utf8");
    analyses.push(generateAstCallGraph(source, path.resolve("examples", file)));
  }

  const graph = buildRelatedCallGraph(path.resolve("examples", "UserFragment.kt"), analyses, { maxDepth: 4 });
  const edges = graph.edges.map((edge) => `${edge.from}->${edge.to}`);

  assert.ok(edges.includes("UserFragment.onViewCreated->UserViewModel.loadUsers"));
  assert.ok(edges.includes("UserViewModel.loadUsers->UserViewModel.refresh"));
  assert.ok(edges.includes("UserViewModel.refresh->UserRepository.fetchUsers"));
});
