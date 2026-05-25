#!/usr/bin/env node
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { generateAstCallGraph } from "./generator.js";
import { buildRelatedCallGraph } from "./projectGraph.js";

const SOURCE_EXTENSIONS = new Set([".kt", ".java"]);
const DEFAULT_IGNORED_DIRS = new Set([
  ".git",
  ".gradle",
  ".idea",
  ".kotlin",
  ".codegraph",
  "build",
  "node_modules",
  "out"
]);

function printHelp() {
  console.log(`Usage:
  node src/cli.js <source-file-or-directory> [--out <output-path>] [--pretty]
  node src/cli.js <project-directory> --out <output-directory> --pretty
  node src/cli.js <entry-file> --related-file --project <project-directory> [--depth 4] --out <output-json> --pretty
  node src/cli.js <entry-folder> --project <project-directory> [--depth 4] --out <output-directory> --pretty

Examples:
  node src/cli.js app/src/main/java/com/example/UserFragment.kt --pretty
  node src/cli.js UserFragment.kt --out output/user-fragment.ast.json --pretty
  node src/cli.js "E:\\My Application\\MyApplication" --out output/MyApplication --pretty
  node src/cli.js "E:\\My Application\\MyApplication\\app\\src\\main\\java\\com\\example\\FragmentA.kt" --related-file --project "E:\\My Application\\MyApplication" --out output/fragment-a.related-callgraph.json --pretty
  node src/cli.js "E:\\My Application\\MyApplication\\app\\src\\main\\java\\com\\example\\myapplication" --project "E:\\My Application\\MyApplication" --out output/related-myapplication --pretty

Notes:
  - Supports Kotlin (.kt) and Java (.java) source files.
  - Directory mode scans recursively and ignores build/.git/.gradle/.idea by default.
  - Related file mode starts from one entry file and follows calls into other project classes.
  - Passing a file with --project still runs related file mode, even without --related-file.
  - Output is an AI-friendly semantic AST summary plus intra-file call graph.
  - This is a lightweight static analyzer, not a full compiler symbol resolver.`);
}

function parseArgs(argv) {
  const args = {
    sourceFile: null,
    out: null,
    pretty: false,
    project: null,
    depth: 4,
    relatedFile: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--pretty") {
      args.pretty = true;
    } else if (arg === "--related-file") {
      args.relatedFile = true;
    } else if (arg === "--out" || arg === "-o") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error(`Missing value for ${arg}`);
      }
      args.out = value;
      i += 1;
    } else if (arg === "--project" || arg === "-p") {
      const value = argv[i + 1];
      if (!value) {
        throw new Error(`Missing value for ${arg}`);
      }
      args.project = value;
      i += 1;
    } else if (arg === "--depth") {
      const value = argv[i + 1];
      if (!value || !Number.isInteger(Number(value))) {
        throw new Error(`Missing or invalid integer value for ${arg}`);
      }
      args.depth = Number(value);
      i += 1;
    } else if (!args.sourceFile) {
      args.sourceFile = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  return args;
}

async function findSourceFiles(rootDir) {
  const files = [];

  async function walk(currentDir) {
    const entries = await readdir(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (!DEFAULT_IGNORED_DIRS.has(entry.name)) {
          await walk(fullPath);
        }
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        files.push(fullPath);
      }
    }
  }

  await walk(rootDir);
  return files.sort((a, b) => a.localeCompare(b));
}

function outputPathForSource(sourcePath, rootDir, outputDir) {
  const relative = path.relative(rootDir, sourcePath);
  return path.join(outputDir, `${relative}.ast.json`);
}

async function generateForFile(sourcePath, pretty) {
  const source = await readFile(sourcePath, "utf8");
  return generateAstCallGraph(source, sourcePath);
}

async function runFileMode(inputPath, args) {
  const result = await generateForFile(inputPath, args.pretty);
  const json = JSON.stringify(result, null, args.pretty ? 2 : 0);

  if (args.out) {
    const outputPath = path.resolve(args.out);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${json}\n`, "utf8");
    console.log(outputPath);
  } else {
    console.log(json);
  }
}

async function runDirectoryMode(inputPath, args) {
  const outputDir = path.resolve(args.out ?? path.join(process.cwd(), "output", path.basename(inputPath)));
  const sourceFiles = await findSourceFiles(inputPath);
  const files = [];
  const aggregate = {
    schemaVersion: "0.1.0",
    generator: "android-ast-callgraph-generator",
    project: {
      path: inputPath,
      scannedExtensions: [...SOURCE_EXTENSIONS],
      ignoredDirectories: [...DEFAULT_IGNORED_DIRS]
    },
    files,
    summary: {
      fileCount: 0,
      classCount: 0,
      methodCount: 0,
      propertyCount: 0,
      callCount: 0,
      callbackCount: 0
    }
  };

  await mkdir(outputDir, { recursive: true });

  for (const sourcePath of sourceFiles) {
    const result = await generateForFile(sourcePath, args.pretty);
    const outputPath = outputPathForSource(sourcePath, inputPath, outputDir);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(result, null, args.pretty ? 2 : 0)}\n`, "utf8");

    files.push({
      sourcePath,
      outputPath,
      language: result.file.language,
      package: result.file.package,
      classCount: result.summary.classCount,
      methodCount: result.summary.methodCount,
      propertyCount: result.summary.propertyCount,
      callCount: result.summary.callCount,
      callbackCount: result.summary.callbackCount
    });

    aggregate.summary.fileCount += 1;
    aggregate.summary.classCount += result.summary.classCount;
    aggregate.summary.methodCount += result.summary.methodCount;
    aggregate.summary.propertyCount += result.summary.propertyCount;
    aggregate.summary.callCount += result.summary.callCount;
    aggregate.summary.callbackCount += result.summary.callbackCount;
  }

  const manifestPath = path.join(outputDir, "manifest.ast-callgraph.json");
  await writeFile(manifestPath, `${JSON.stringify(aggregate, null, args.pretty ? 2 : 0)}\n`, "utf8");
  console.log(manifestPath);
}

async function runRelatedMode(entryPath, args) {
  const projectPath = path.resolve(args.project);
  const outputPath = path.resolve(args.out ?? path.join(process.cwd(), "output", `${path.basename(entryPath)}.related-callgraph.json`));
  const sourceFiles = await findSourceFiles(projectPath);
  const analyses = [];

  for (const sourceFile of sourceFiles) {
    analyses.push(await generateForFile(sourceFile, args.pretty));
  }

  const graph = buildRelatedCallGraph(entryPath, analyses, { maxDepth: args.depth });
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(graph, null, args.pretty ? 2 : 0)}\n`, "utf8");
  console.log(outputPath);
}

async function runRelatedFolderMode(entryDir, args) {
  const projectPath = path.resolve(args.project);
  const outputDir = path.resolve(args.out ?? path.join(process.cwd(), "output", `${path.basename(entryDir)}.related-callgraphs`));
  const projectFiles = await findSourceFiles(projectPath);
  const entryFiles = await findSourceFiles(entryDir);
  const analyses = [];
  const graphs = [];
  const aggregate = {
    schemaVersion: "0.2.0",
    generator: "android-ast-callgraph-generator",
    mode: "related-callgraph-folder",
    entryFolder: entryDir,
    project: projectPath,
    maxDepth: args.depth,
    files: graphs,
    summary: {
      entryFileCount: 0,
      nodeCount: 0,
      edgeCount: 0,
      reachedFileCount: 0,
      reachedClassCount: 0,
      unresolvedCallCount: 0
    }
  };

  for (const sourceFile of projectFiles) {
    analyses.push(await generateForFile(sourceFile, args.pretty));
  }

  await mkdir(outputDir, { recursive: true });

  for (const entryFile of entryFiles) {
    const graph = buildRelatedCallGraph(entryFile, analyses, { maxDepth: args.depth });
    const relative = path.relative(entryDir, entryFile);
    const outputPath = path.join(outputDir, `${relative}.related-callgraph.json`);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, `${JSON.stringify(graph, null, args.pretty ? 2 : 0)}\n`, "utf8");

    graphs.push({
      entryFile,
      outputPath,
      classes: graph.entry.classes,
      nodeCount: graph.summary.nodeCount,
      edgeCount: graph.summary.edgeCount,
      reachedFileCount: graph.summary.reachedFileCount,
      reachedClassCount: graph.summary.reachedClassCount,
      unresolvedCallCount: graph.summary.unresolvedCallCount
    });

    aggregate.summary.entryFileCount += 1;
    aggregate.summary.nodeCount += graph.summary.nodeCount;
    aggregate.summary.edgeCount += graph.summary.edgeCount;
    aggregate.summary.reachedFileCount += graph.summary.reachedFileCount;
    aggregate.summary.reachedClassCount += graph.summary.reachedClassCount;
    aggregate.summary.unresolvedCallCount += graph.summary.unresolvedCallCount;
  }

  const manifestPath = path.join(outputDir, "manifest.related-callgraph.json");
  await writeFile(manifestPath, `${JSON.stringify(aggregate, null, args.pretty ? 2 : 0)}\n`, "utf8");
  console.log(manifestPath);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.sourceFile) {
    printHelp();
    process.exit(args.help ? 0 : 1);
  }

  const inputPath = path.resolve(args.sourceFile);
  const inputStat = await stat(inputPath);

  if (args.project) {
    if (inputStat.isDirectory()) {
      if (args.relatedFile) {
        throw new Error("--related-file requires a source file, not a folder");
      }
      await runRelatedFolderMode(inputPath, args);
      return;
    }
    if (!inputStat.isFile()) {
      throw new Error("--project mode requires a source file or source folder as the first argument");
    }
    await runRelatedMode(inputPath, args);
    return;
  }

  if (inputStat.isDirectory()) {
    await runDirectoryMode(inputPath, args);
    return;
  }

  await runFileMode(inputPath, args);
}

main().catch((error) => {
  console.error(`ast-callgraph: ${error.message}`);
  process.exit(1);
});
