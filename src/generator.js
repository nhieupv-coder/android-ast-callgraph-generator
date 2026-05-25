import path from "node:path";

const KOTLIN_DECLARATION =
  /\b(?:(?:public|private|protected|internal|open|override|suspend|inline|tailrec|operator|infix|external|final|abstract|data|sealed|value|inner|companion|lateinit|const)\s+)*(class|interface|object|enum\s+class|data\s+class|sealed\s+class)\s+([A-Za-z_][\w]*)\s*(?:<[^>{}]+>)?\s*(?:\(([^{}]*)\))?\s*(?::\s*([^{\n]+))?/g;

const JAVA_DECLARATION =
  /\b(?:(?:public|private|protected|static|final|abstract|sealed|non-sealed|strictfp)\s+)*(class|interface|enum|record)\s+([A-Za-z_][\w]*)\s*(?:<[^>{}]+>)?\s*(?:extends\s+([A-Za-z_][\w.<>]*))?\s*(?:implements\s+([^{]+))?/g;

const KOTLIN_METHOD =
  /\b(?:(?:public|private|protected|internal|open|override|suspend|inline|tailrec|operator|infix|external|final|abstract)\s+)*fun\s+(?:<[^>{}]+>\s*)?([A-Za-z_][\w]*)\s*\(([^)]*)\)\s*(?::\s*([^{=\n]+))?\s*(?:=|\{)/g;

const JAVA_METHOD =
  /\b(?:(?:public|private|protected|static|final|abstract|synchronized|native|strictfp|default)\s+)*(?:<[^>{}]+>\s*)?([A-Za-z_$][\w$<>\[\].?,\s]*)\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*(?:throws\s+[^{]+)?\s*\{/g;

const KOTLIN_PROPERTY =
  /\b(?:(?:public|private|protected|internal|override|lateinit|const)\s+)*(val|var)\s+([A-Za-z_][\w]*)\s*(?::\s*([^=\n]+?)(?=\s*(?:=|by|\n|$)))?(?:\s+(by)\s+([^\n]+)|\s*=\s*([^\n]+))?/g;

const JAVA_FIELD =
  /\b(?:(?:public|private|protected|static|final|volatile|transient)\s+)+([A-Za-z_$][\w$<>\[\].?,\s]*)\s+([A-Za-z_$][\w$]*)\s*(?:=[^;]*)?;/g;

const CALL_PATTERN =
  /(?<!\b(?:class|interface|enum|record|fun|if|for|while|when|switch|catch|return|throw|new|super|this)\s*)\b([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\s*\(/g;

const CALLBACK_WITH_ARGS_PATTERN =
  /\b([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\s*\([^)]*\)\s*\{/g;

const TRAILING_LAMBDA_PATTERN =
  /\b([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*)*)\s*(?:<[^>{}]+>\s*)?\{/g;

const ANDROID_LIFECYCLE = new Set([
  "onAttach",
  "onCreate",
  "onCreateView",
  "onViewCreated",
  "onStart",
  "onResume",
  "onPause",
  "onStop",
  "onDestroyView",
  "onDestroy",
  "onDetach",
  "onActivityCreated",
  "onSaveInstanceState",
  "onRequestPermissionsResult",
  "onActivityResult"
]);

export function generateAstCallGraph(source, sourcePath = "input") {
  const language = detectLanguage(sourcePath, source);
  const cleanSource = stripCommentsAndStrings(source);
  const lineStarts = computeLineStarts(source);
  const imports = parseImports(cleanSource, language);
  const packageName = parsePackage(cleanSource, language);
  const classes = parseClasses(cleanSource, language, lineStarts);
  const methods = parseMethods(cleanSource, language, lineStarts);
  const properties = parseProperties(cleanSource, language, lineStarts);
  const methodRanges = attachMethodRanges(cleanSource, methods, lineStarts);
  attachClassMembers(classes, methodRanges, properties);

  const knownMethods = new Set(methodRanges.map((method) => method.name));
  const calls = methodRanges.flatMap((method) =>
    parseCalls(cleanSource.slice(method.bodyStart, method.bodyEnd), method, knownMethods, lineStarts)
  );

  const callbacks = methodRanges.flatMap((method) =>
    parseCallbacks(cleanSource.slice(method.bodyStart, method.bodyEnd), method, lineStarts)
  );

  return {
    schemaVersion: "0.1.0",
    generator: "android-ast-callgraph-generator",
    file: {
      path: sourcePath,
      name: path.basename(sourcePath),
      language,
      package: packageName
    },
    imports,
    classes,
    topLevelMethods: methodRanges
      .filter((method) => !method.className)
      .map(formatMethod),
    topLevelProperties: properties
      .filter((property) => !property.className)
      .map(formatProperty),
    callGraph: calls,
    callbacks,
    summary: {
      classCount: classes.length,
      methodCount: methodRanges.length,
      propertyCount: properties.length,
      callCount: calls.length,
      callbackCount: callbacks.length,
      limitations: [
        "Calls are detected syntactically inside one file.",
        "Overloads, imports, inheritance, and Gradle classpath symbols are not fully resolved.",
        "Use CodeGraph, Kotlin Analysis API, JavaParser Symbol Solver, or Android UAST for compiler-grade resolution."
      ]
    }
  };
}

function detectLanguage(sourcePath, source) {
  const ext = path.extname(sourcePath).toLowerCase();
  if (ext === ".kt" || ext === ".kts") return "kotlin";
  if (ext === ".java") return "java";
  if (/\bfun\s+[A-Za-z_]\w*\s*\(/.test(source) || /\bval\s+[A-Za-z_]\w*/.test(source)) return "kotlin";
  return "java";
}

function parsePackage(source, language) {
  const match = source.match(language === "kotlin" ? /^\s*package\s+([A-Za-z_][\w.]*)/m : /^\s*package\s+([A-Za-z_][\w.]*)\s*;/m);
  return match?.[1] ?? null;
}

function parseImports(source, language) {
  const pattern = language === "kotlin" ? /^\s*import\s+([A-Za-z_][\w.*]*)(?:\s+as\s+([A-Za-z_][\w]*))?/gm : /^\s*import\s+(?:static\s+)?([A-Za-z_][\w.*]*)\s*;/gm;
  const imports = [];
  let match;
  while ((match = pattern.exec(source))) {
    imports.push({
      name: match[1],
      alias: match[2] ?? null,
      wildcard: match[1].endsWith(".*")
    });
  }
  return imports;
}

function parseClasses(source, language, lineStarts) {
  const pattern = language === "kotlin" ? KOTLIN_DECLARATION : JAVA_DECLARATION;
  const classes = [];
  let match;
  while ((match = pattern.exec(source))) {
    const keyword = match[1].replace(/\s+/g, " ");
    const name = match[2];
    const bodyStart = source.indexOf("{", pattern.lastIndex - 1);
    const bodyEnd = bodyStart >= 0 ? findMatchingBrace(source, bodyStart) : -1;
    const inheritance = language === "kotlin"
      ? parseKotlinInheritance(match[4])
      : parseJavaInheritance(match[3], match[4]);

    classes.push({
      name,
      kind: keyword,
      extends: inheritance.extends,
      implements: inheritance.implements,
      range: rangeFor(source, match.index, bodyEnd >= 0 ? bodyEnd + 1 : pattern.lastIndex, lineStarts),
      methods: [],
      properties: []
    });
  }
  return classes;
}

function parseKotlinInheritance(raw) {
  if (!raw) return { extends: null, implements: [] };
  const parts = raw.split(",").map((part) => part.trim().replace(/\(.*/, "")).filter(Boolean);
  return {
    extends: parts[0] ?? null,
    implements: parts.slice(1)
  };
}

function parseJavaInheritance(extended, implemented) {
  return {
    extends: extended ?? null,
    implements: implemented ? implemented.split(",").map((item) => item.trim()).filter(Boolean) : []
  };
}

function parseMethods(source, language, lineStarts) {
  const pattern = language === "kotlin" ? KOTLIN_METHOD : JAVA_METHOD;
  const methods = [];
  let match;
  while ((match = pattern.exec(source))) {
    const name = language === "kotlin" ? match[1] : match[2];
    const params = language === "kotlin" ? match[2] : match[3];
    const returnType = language === "kotlin" ? cleanType(match[3]) : cleanType(match[1]);
    const openIndex = source.indexOf("{", pattern.lastIndex - 1);
    const expressionBody = openIndex < 0 || source.slice(pattern.lastIndex - 1, pattern.lastIndex + 8).trimStart().startsWith("=");
    const bodyStart = expressionBody ? pattern.lastIndex : openIndex + 1;
    const bodyEnd = expressionBody ? findExpressionBodyEnd(source, pattern.lastIndex) : findMatchingBrace(source, openIndex);

    methods.push({
      name,
      returnType,
      parameters: parseParameters(params, language),
      range: rangeFor(source, match.index, bodyEnd >= 0 ? bodyEnd + 1 : pattern.lastIndex, lineStarts),
      declarationStart: match.index,
      bodyStart,
      bodyEnd: bodyEnd >= 0 ? bodyEnd : pattern.lastIndex,
      className: null,
      lifecycle: ANDROID_LIFECYCLE.has(name)
    });
  }
  return methods;
}

function parseProperties(source, language, lineStarts) {
  const pattern = language === "kotlin" ? KOTLIN_PROPERTY : JAVA_FIELD;
  const properties = [];
  let match;
  while ((match = pattern.exec(source))) {
    properties.push({
      name: language === "kotlin" ? match[2] : match[2],
      kind: language === "kotlin" ? match[1] : "field",
      type: cleanType(language === "kotlin" ? match[3] : match[1]) ?? inferTypeFromInitializer(language === "kotlin" ? match[6] : null),
      delegate: language === "kotlin" && match[4] ? cleanType(match[5]) : null,
      initializer: language === "kotlin" ? cleanType(match[6]) : null,
      className: null,
      range: rangeFor(source, match.index, pattern.lastIndex, lineStarts)
    });
  }
  return properties;
}

function attachMethodRanges(source, methods) {
  return methods.filter((method) => method.bodyEnd >= method.bodyStart && !isControlLikeFalsePositive(source, method));
}

function attachClassMembers(classes, methods, properties) {
  for (const method of methods) {
    const owner = innermostClass(classes, method.declarationStart);
    method.className = owner?.name ?? null;
    if (owner) owner.methods.push(formatMethod(method));
  }

  for (const property of properties) {
    const owner = innermostClass(classes, property.range.startOffset);
    property.className = owner?.name ?? null;
    if (owner) owner.properties.push(formatProperty(property));
  }
}

function innermostClass(classes, offset) {
  return classes
    .filter((item) => item.range.startOffset <= offset && offset <= item.range.endOffset)
    .sort((a, b) => (a.range.endOffset - a.range.startOffset) - (b.range.endOffset - b.range.startOffset))[0] ?? null;
}

function parseCalls(body, method, knownMethods, lineStarts) {
  const calls = [];
  const seen = new Set();
  let match;
  while ((match = CALL_PATTERN.exec(body))) {
    const callee = match[1];
    const simpleName = callee.split(".").at(-1);
    if (!simpleName || simpleName === method.name || isIgnoredCall(simpleName)) continue;

    const absoluteOffset = method.bodyStart + match.index;
    const key = `${method.name}:${callee}:${absoluteOffset}`;
    if (seen.has(key)) continue;
    seen.add(key);

    calls.push({
      from: qualifiedMethodName(method),
      to: callee,
      resolvedInFile: knownMethods.has(simpleName),
      kind: inferCallKind(callee, simpleName),
      line: offsetToLine(lineStarts, absoluteOffset),
      column: offsetToColumn(lineStarts, absoluteOffset)
    });
  }
  return calls;
}

function parseCallbacks(body, method, lineStarts) {
  const callbacks = [];
  collectCallbacks(CALLBACK_WITH_ARGS_PATTERN, body, method, lineStarts, callbacks);
  collectCallbacks(TRAILING_LAMBDA_PATTERN, body, method, lineStarts, callbacks);
  return callbacks;
}

function collectCallbacks(pattern, body, method, lineStarts, callbacks) {
  const seen = new Set(callbacks.map((callback) => `${callback.owner}:${callback.line}:${callback.column}`));
  pattern.lastIndex = 0;
  let match;
  while ((match = pattern.exec(body))) {
    const owner = match[1];
    if (isIgnoredCall(owner.split(".").at(-1))) continue;
    const absoluteOffset = method.bodyStart + match.index;
    const line = offsetToLine(lineStarts, absoluteOffset);
    const column = offsetToColumn(lineStarts, absoluteOffset);
    const key = `${owner}:${line}:${column}`;
    if (seen.has(key)) continue;
    seen.add(key);
    callbacks.push({
      owner,
      declaredInside: qualifiedMethodName(method),
      line,
      column
    });
  }
}

function inferCallKind(callee, simpleName) {
  if (callee.includes(".")) return "member-or-qualified-call";
  if (/^[A-Z]/.test(simpleName)) return "constructor-or-static-call";
  return "local-or-imported-call";
}

function isIgnoredCall(name) {
  return new Set(["if", "for", "while", "when", "switch", "catch", "super", "this", "return", "throw"]).has(name);
}

function isControlLikeFalsePositive(source, method) {
  const before = source.slice(Math.max(0, method.declarationStart - 20), method.declarationStart);
  return /\b(if|for|while|switch|catch)\s*$/.test(before);
}

function parseParameters(raw, language) {
  if (!raw?.trim()) return [];
  return splitTopLevel(raw, ",").map((param) => {
    const trimmed = param.trim();
    if (language === "kotlin") {
      const match = trimmed.match(/(?:val|var)?\s*([A-Za-z_][\w]*)\s*:\s*([^=]+)(?:=.*)?/);
      return {
        name: match?.[1] ?? trimmed,
        type: cleanType(match?.[2]),
        raw: trimmed
      };
    }

    const tokens = trimmed.replace(/\s+/g, " ").split(" ");
    return {
      name: tokens.at(-1)?.replace(/\[\]$/, "") ?? trimmed,
      type: cleanType(tokens.slice(0, -1).join(" ")),
      raw: trimmed
    };
  });
}

function splitTopLevel(input, separator) {
  const parts = [];
  let current = "";
  let depth = 0;
  for (const char of input) {
    if ("(<[".includes(char)) depth += 1;
    if (")>]".includes(char)) depth -= 1;
    if (char === separator && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  if (current) parts.push(current);
  return parts;
}

function cleanType(type) {
  return type?.trim().replace(/\s+/g, " ") || null;
}

function formatMethod(method) {
  return {
    name: method.name,
    qualifiedName: qualifiedMethodName(method),
    returnType: method.returnType,
    parameters: method.parameters,
    lifecycle: method.lifecycle,
    range: publicRange(method.range)
  };
}

function formatProperty(property) {
  return {
    name: property.name,
    kind: property.kind,
    type: property.type,
    delegate: property.delegate,
    initializer: property.initializer,
    range: publicRange(property.range)
  };
}

function inferTypeFromInitializer(initializer) {
  const match = initializer?.trim().match(/^([A-Z][A-Za-z_0-9]*)\s*(?:<[^>]+>)?\s*\(/);
  return match?.[1] ?? null;
}

function qualifiedMethodName(method) {
  return method.className ? `${method.className}.${method.name}` : method.name;
}

function publicRange(range) {
  return {
    startLine: range.startLine,
    startColumn: range.startColumn,
    endLine: range.endLine,
    endColumn: range.endColumn
  };
}

function rangeFor(source, startOffset, endOffset, lineStarts) {
  return {
    startOffset,
    endOffset,
    startLine: offsetToLine(lineStarts, startOffset),
    startColumn: offsetToColumn(lineStarts, startOffset),
    endLine: offsetToLine(lineStarts, endOffset),
    endColumn: offsetToColumn(lineStarts, endOffset)
  };
}

function computeLineStarts(source) {
  const starts = [0];
  for (let i = 0; i < source.length; i += 1) {
    if (source[i] === "\n") starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (lineStarts[mid] <= offset) low = mid + 1;
    else high = mid - 1;
  }
  return high + 1;
}

function offsetToColumn(lineStarts, offset) {
  const line = offsetToLine(lineStarts, offset);
  return offset - lineStarts[line - 1] + 1;
}

function findMatchingBrace(source, openIndex) {
  if (openIndex < 0 || source[openIndex] !== "{") return -1;
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    if (source[i] === "}") depth -= 1;
    if (depth === 0) return i;
  }
  return -1;
}

function findExpressionBodyEnd(source, start) {
  const newline = source.indexOf("\n", start);
  return newline >= 0 ? newline : source.length;
}

function stripCommentsAndStrings(source) {
  let output = "";
  let state = "code";
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    const next = source[i + 1];

    if (state === "code") {
      if (char === "/" && next === "/") {
        output += "  ";
        i += 1;
        state = "lineComment";
      } else if (char === "/" && next === "*") {
        output += "  ";
        i += 1;
        state = "blockComment";
      } else if (char === "\"") {
        output += "\"";
        state = source.slice(i, i + 3) === "\"\"\"" ? "tripleString" : "string";
        if (state === "tripleString") {
          output += "\"\"";
          i += 2;
        }
      } else if (char === "'") {
        output += "'";
        state = "char";
      } else {
        output += char;
      }
    } else if (state === "lineComment") {
      if (char === "\n") {
        output += "\n";
        state = "code";
      } else {
        output += " ";
      }
    } else if (state === "blockComment") {
      if (char === "*" && next === "/") {
        output += "  ";
        i += 1;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
    } else if (state === "string") {
      if (char === "\\" && next) {
        output += "  ";
        i += 1;
      } else if (char === "\"") {
        output += "\"";
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
    } else if (state === "tripleString") {
      if (source.slice(i, i + 3) === "\"\"\"") {
        output += "\"\"\"";
        i += 2;
        state = "code";
      } else {
        output += char === "\n" ? "\n" : " ";
      }
    } else if (state === "char") {
      if (char === "\\" && next) {
        output += "  ";
        i += 1;
      } else if (char === "'") {
        output += "'";
        state = "code";
      } else {
        output += " ";
      }
    }
  }
  return output;
}
