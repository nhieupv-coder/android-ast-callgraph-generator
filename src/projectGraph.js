import path from "node:path";

const DEFAULT_MAX_DEPTH = 4;

export function buildRelatedCallGraph(entryFile, analyses, options = {}) {
  const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : DEFAULT_MAX_DEPTH;
  const index = buildIndex(analyses);
  const entry = analyses.find((analysis) => samePath(analysis.file.path, entryFile));
  if (!entry) {
    throw new Error(`Entry file is not part of the project scan: ${entryFile}`);
  }

  const queue = entryPointsForFile(entry, index).map((id) => ({ id, depth: 0, via: "entry-file" }));
  const visited = new Set();
  const nodes = [];
  const edges = [];
  const unresolvedCalls = [];
  const reachedFiles = new Map();
  const reachedClasses = new Map();

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current.id) || current.depth > maxDepth) continue;
    visited.add(current.id);

    const method = index.methodsById.get(current.id);
    if (!method) continue;
    nodes.push(formatNode(method, current.depth, current.via));
    rememberFile(reachedFiles, method.file);
    if (method.className) rememberClass(reachedClasses, method.className, method.file);

    for (const call of method.calls) {
      const resolutions = resolveCall(call, method, index);
      if (resolutions.length === 0) {
        unresolvedCalls.push(formatUnresolved(call, method));
        continue;
      }

      for (const resolved of resolutions) {
        edges.push({
          from: method.id,
          to: resolved.id,
          call: call.to,
          resolution: resolved.reason,
          line: call.line,
          column: call.column
        });

        if (!visited.has(resolved.id) && current.depth + 1 <= maxDepth) {
          queue.push({ id: resolved.id, depth: current.depth + 1, via: call.to });
        }
      }
    }
  }

  return {
    schemaVersion: "0.2.0",
    generator: "android-ast-callgraph-generator",
    mode: "related-callgraph",
    entry: {
      file: entry.file.path,
      classes: entry.classes.map((item) => item.name),
      maxDepth
    },
    project: {
      fileCount: analyses.length
    },
    nodes,
    edges: dedupeEdges(edges),
    reachedFiles: [...reachedFiles.values()],
    reachedClasses: [...reachedClasses.values()],
    unresolvedCalls,
    summary: {
      nodeCount: nodes.length,
      edgeCount: dedupeEdges(edges).length,
      reachedFileCount: reachedFiles.size,
      reachedClassCount: reachedClasses.size,
      unresolvedCallCount: unresolvedCalls.length,
      limitations: [
        "Resolution is static and heuristic-based.",
        "Best supported cases: same-class calls, unique project methods, typed properties, property initializers, and ClassName.method calls.",
        "Dynamic dispatch, overloads, DI bindings, reflection, generated navigation classes, and Gradle classpath symbols may remain unresolved."
      ]
    }
  };
}

function buildIndex(analyses) {
  const index = {
    methodsById: new Map(),
    methodsBySimpleName: new Map(),
    methodsByClassAndName: new Map(),
    classesByName: new Map(),
    propertiesByClass: new Map()
  };

  for (const analysis of analyses) {
    for (const classInfo of analysis.classes) {
      const classRecord = {
        name: classInfo.name,
        package: analysis.file.package,
        file: analysis.file.path,
        extends: classInfo.extends,
        implements: classInfo.implements
      };
      append(index.classesByName, classInfo.name, classRecord);

      for (const property of classInfo.properties) {
        append(index.propertiesByClass, classInfo.name, {
          ...property,
          className: classInfo.name,
          file: analysis.file.path
        });
      }

      for (const method of classInfo.methods) {
        addMethod(index, analysis, classInfo.name, method);
      }
    }

    for (const method of analysis.topLevelMethods) {
      addMethod(index, analysis, null, method);
    }
  }

  return index;
}

function addMethod(index, analysis, className, method) {
  const id = className ? `${className}.${method.name}` : method.name;
  const calls = analysis.callGraph.filter((edge) => edge.from === id);
  const record = {
    ...method,
    id,
    name: method.name,
    className,
    file: analysis.file.path,
    package: analysis.file.package,
    calls
  };
  index.methodsById.set(id, record);
  append(index.methodsBySimpleName, method.name, record);
  if (className) index.methodsByClassAndName.set(`${className}.${method.name}`, record);
}

function entryPointsForFile(entry, index) {
  const classNames = new Set(entry.classes.map((item) => item.name));
  const lifecycle = [];
  const others = [];

  for (const method of index.methodsById.values()) {
    if (samePath(method.file, entry.file.path) && (!method.className || classNames.has(method.className))) {
      if (method.lifecycle) lifecycle.push(method.id);
      else others.push(method.id);
    }
  }

  return lifecycle.length > 0 ? lifecycle : others;
}

function resolveCall(call, method, index) {
  const callee = call.to;
  const parts = callee.split(".");
  const simpleName = parts.at(-1);
  if (!simpleName) return [];

  if (parts.length === 1) {
    const sameClass = method.className ? index.methodsByClassAndName.get(`${method.className}.${simpleName}`) : null;
    if (sameClass) return [{ id: sameClass.id, reason: "same-class-method" }];

    const byName = index.methodsBySimpleName.get(simpleName) ?? [];
    if (byName.length === 1) return [{ id: byName[0].id, reason: "unique-project-method-name" }];
    return [];
  }

  const qualifier = parts[0];
  const classCall = index.methodsByClassAndName.get(`${qualifier}.${simpleName}`);
  if (classCall) return [{ id: classCall.id, reason: "class-or-object-qualified-call" }];

  const propertyType = resolvePropertyType(method.className, qualifier, index);
  if (propertyType) {
    const target = index.methodsByClassAndName.get(`${propertyType}.${simpleName}`);
    if (target) return [{ id: target.id, reason: "typed-property-call" }];
  }

  const importedClass = findClassBySimpleName(qualifier, index);
  if (importedClass) {
    const target = index.methodsByClassAndName.get(`${importedClass.name}.${simpleName}`);
    if (target) return [{ id: target.id, reason: "project-class-qualified-call" }];
  }

  return [];
}

function resolvePropertyType(className, propertyName, index) {
  if (!className) return null;
  const properties = index.propertiesByClass.get(className) ?? [];
  const property = properties.find((item) => item.name === propertyName);
  if (!property?.type) return null;
  return normalizeType(property.type);
}

function normalizeType(type) {
  return type
    .replace(/[?!]/g, "")
    .replace(/<.*>/, "")
    .split(".")
    .at(-1)
    ?.trim() ?? null;
}

function findClassBySimpleName(name, index) {
  const classes = index.classesByName.get(name) ?? [];
  return classes.length === 1 ? classes[0] : null;
}

function formatNode(method, depth, reachedVia) {
  return {
    id: method.id,
    name: method.name,
    className: method.className,
    file: method.file,
    package: method.package,
    lifecycle: method.lifecycle,
    depth,
    reachedVia,
    range: method.range
  };
}

function formatUnresolved(call, method) {
  return {
    from: method.id,
    to: call.to,
    kind: call.kind,
    line: call.line,
    column: call.column
  };
}

function rememberFile(files, file) {
  files.set(file, {
    path: file,
    name: path.basename(file)
  });
}

function rememberClass(classes, className, file) {
  classes.set(className, {
    name: className,
    file
  });
}

function dedupeEdges(edges) {
  const seen = new Set();
  return edges.filter((edge) => {
    const key = `${edge.from}->${edge.to}:${edge.call}:${edge.line}:${edge.column}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function append(map, key, value) {
  const values = map.get(key) ?? [];
  values.push(value);
  map.set(key, values);
}

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}
