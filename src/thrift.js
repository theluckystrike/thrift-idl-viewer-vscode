'use strict';
// Offline parser, wire-safety auditor, differ and RPC catalog exporter for *.thrift Apache Thrift IDL files.
// Plain JavaScript, zero thrift compiler, zero shell or network calls.

const PRIMITIVE_TYPES = new Set([
  'bool', 'byte', 'i8', 'i16', 'i32', 'i64', 'double', 'string', 'binary', 'uuid', 'void',
]);

function stripCommentsPreserveLines(src) {
  let out = '';
  let inBlock = false;
  let inStr = false;
  let quote = '';
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        out += '  ';
        i += 1;
      } else {
        out += ch === '\n' ? '\n' : ' ';
      }
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\' && i + 1 < src.length) {
        out += next;
        i += 1;
      } else if (ch === quote) {
        inStr = false;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = true;
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      out += '  ';
      i += 1;
      continue;
    }
    if ((ch === '/' && next === '/') || ch === '#') {
      while (i < src.length && src[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      if (i < src.length) out += '\n';
      continue;
    }
    out += ch;
  }
  return out;
}

function extractTypeTokens(typeStr) {
  if (!typeStr) return [];
  const tokens = [];
  const matches = typeStr.match(/[a-zA-Z_][a-zA-Z0-9_.]*/g) || [];
  for (const tok of matches) {
    if (PRIMITIVE_TYPES.has(tok) || tok === 'list' || tok === 'set' || tok === 'map') continue;
    const base = tok.includes('.') ? tok.split('.').pop() : tok;
    tokens.push(base);
  }
  return tokens;
}

function parseFieldList(text, startLine, parentKind, parentName) {
  const fields = [];
  const rawLines = text.split(/\r?\n/);
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const line = rawLines[i].trim().replace(/[,;]\s*$/, '').trim();
    if (!line || line === '{' || line === '}') continue;
    // Match: [id:] [required|optional] <type> <name> [= default] [(annotations)]
    const m = line.match(/^(?:(-?\d+)\s*:\s*)?(?:(required|optional)\s+)?([a-zA-Z_][a-zA-Z0-9_.<>,\s]*?)\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*=\s*([^()]+?))?(?:\s*\([^)]*\))?\s*$/);
    if (!m) continue;
    const id = m[1] !== undefined ? Number(m[1]) : null;
    const req = m[2] || 'default';
    const type = m[3].trim().replace(/\s+/g, ' ');
    const name = m[4].trim();
    const defaultVal = m[5] !== undefined ? m[5].trim() : '';
    fields.push({
      parentKind,
      parentName,
      line: lineNo,
      id,
      requiredness: req,
      type,
      name,
      defaultVal,
      raw: rawLines[i].trim(),
    });
  }
  return fields;
}

function parseInlineParams(paramText, lineNo, parentKind, parentName) {
  const params = [];
  if (!paramText || !paramText.trim()) return params;
  // Split top-level commas (outside <...>)
  const parts = [];
  let cur = '';
  let angle = 0;
  for (const ch of paramText) {
    if (ch === '<') angle += 1;
    else if (ch === '>') angle = Math.max(0, angle - 1);
    if ((ch === ',' || ch === ';') && angle === 0) {
      if (cur.trim()) parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  for (const part of parts) {
    const m = part.match(/^(?:(-?\d+)\s*:\s*)?(?:(required|optional)\s+)?([a-zA-Z_][a-zA-Z0-9_.<>,\s]*?)\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*=\s*([^()]+?))?(?:\s*\([^)]*\))?\s*$/);
    if (!m) continue;
    params.push({
      parentKind,
      parentName,
      line: lineNo,
      id: m[1] !== undefined ? Number(m[1]) : null,
      requiredness: m[2] || 'default',
      type: m[3].trim().replace(/\s+/g, ' '),
      name: m[4].trim(),
      defaultVal: m[5] !== undefined ? m[5].trim() : '',
    });
  }
  return params;
}

function parseEnumValues(blockText, startLine) {
  const values = [];
  const rawLines = blockText.split(/\r?\n/);
  let nextVal = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = startLine + i;
    const cleaned = rawLines[i].replace(/^\s*\{|\}\s*$/g, '').trim();
    if (!cleaned) continue;
    const entries = cleaned.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
    for (const entry of entries) {
      const m = entry.match(/^([a-zA-Z_][a-zA-Z0-9_]*)(?:\s*=\s*(-?\d+|0x[0-9a-fA-F]+))?/);
      if (!m) continue;
      const val = m[2] !== undefined ? Number(m[2]) : nextVal;
      nextVal = val + 1;
      values.push({ name: m[1], value: val, line: lineNo });
    }
  }
  return values;
}

function parseServiceMethods(blockText, startLine, serviceName) {
  const methods = [];
  const rawLines = blockText.split(/\r?\n/);
  let buf = '';
  let stmtLine = startLine;
  let parenDepth = 0;

  const flush = () => {
    const stmt = buf.trim().replace(/[,;]\s*$/, '').trim();
    buf = '';
    if (!stmt || stmt === '{' || stmt === '}') return;
    const m = stmt.match(/^(?:(oneway)\s+)?([a-zA-Z_][a-zA-Z0-9_.<>,\s]*?)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)(?:\s+throws\s*\(([^)]*)\))?/);
    if (!m) return;
    const oneway = Boolean(m[1]);
    const returnType = m[2].trim().replace(/\s+/g, ' ');
    const name = m[3].trim();
    const args = parseInlineParams(m[4] || '', stmtLine, 'method', `${serviceName}.${name}`);
    const throwsList = parseInlineParams(m[5] || '', stmtLine, 'throws', `${serviceName}.${name}`);
    methods.push({
      serviceName,
      line: stmtLine,
      oneway,
      returnType,
      name,
      args,
      throws: throwsList,
      raw: stmt,
    });
  };

  for (let i = 0; i < rawLines.length; i += 1) {
    const t = rawLines[i].trim();
    if (!t) continue;
    if (!buf) stmtLine = startLine + i;
    buf += (buf ? ' ' : '') + t;
    for (const ch of t) {
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    }
    if (parenDepth === 0 && /\)\s*[,;]?\s*$/.test(t)) {
      flush();
    }
  }
  if (buf.trim()) flush();
  return methods;
}

function parseThriftIdl(buf, fileName = 'service.thrift') {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  const clean = stripCommentsPreserveLines(text);
  const rawLines = text.split(/\r?\n/);
  const lines = clean.split(/\r?\n/);

  const namespaces = [];
  const includes = [];
  const typedefs = [];
  const declarations = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    const lineNo = i + 1;
    if (!line) continue;

    let m = line.match(/^namespace\s+([a-zA-Z0-9_*.-]+)\s+([a-zA-Z_][a-zA-Z0-9_.:-]*)/);
    if (m) {
      namespaces.push({ scope: m[1], name: m[2], line: lineNo });
      continue;
    }
    m = line.match(/^include\s+"([^"]+)"/);
    if (m) {
      includes.push({ path: m[1], line: lineNo });
      continue;
    }
    m = line.match(/^typedef\s+(.+?)\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*[,;]?$/);
    if (m) {
      typedefs.push({ baseType: m[1].trim(), alias: m[2].trim(), line: lineNo });
      continue;
    }

    const dm = line.match(/^(service|struct|union|enum|exception)\s+([a-zA-Z_][a-zA-Z0-9_]*)(?:\s+extends\s+([a-zA-Z_][a-zA-Z0-9_.]*))?/);
    if (dm) {
      const kind = dm[1];
      const name = dm[2];
      const extendsName = dm[3] || '';

      let endIdx = i;
      let depth = 0;
      let sawBrace = false;
      for (let j = i; j < lines.length; j += 1) {
        for (const ch of lines[j]) {
          if (ch === '{') { depth += 1; sawBrace = true; }
          else if (ch === '}') depth -= 1;
        }
        endIdx = j;
        if (sawBrace && depth <= 0) break;
      }

      const blockClean = lines.slice(i, endIdx + 1).join('\n');
      const openPos = blockClean.indexOf('{');
      const closePos = blockClean.lastIndexOf('}');
      const inner = openPos >= 0 && closePos > openPos ? blockClean.slice(openPos + 1, closePos) : '';
      const innerOffset = openPos >= 0 ? blockClean.slice(0, openPos).split('\n').length - 1 : 0;
      const blockStartLine = lineNo + innerOffset;
      const rawBlock = rawLines.slice(i, endIdx + 1).join('\n');

      let fields = [];
      let enumValues = [];
      let methods = [];
      if (kind === 'struct' || kind === 'union' || kind === 'exception') {
        fields = parseFieldList(inner, blockStartLine, kind, name);
      } else if (kind === 'enum') {
        enumValues = parseEnumValues(inner, blockStartLine);
      } else if (kind === 'service') {
        methods = parseServiceMethods(inner, blockStartLine, name);
      }

      declarations.push({
        index: declarations.length + 1,
        kind,
        name,
        extendsName,
        line: lineNo,
        endLine: endIdx + 1,
        fields,
        enumValues,
        methods,
        raw: rawBlock,
        findings: [],
      });
      i = endIdx;
    }
  }

  const kindByName = new Map();
  const enumNames = new Set();
  for (const d of declarations) {
    kindByName.set(d.name, d.kind);
    if (d.kind === 'enum') enumNames.add(d.name);
  }

  // Track all referenced type names across services, structs, unions, exceptions
  const referencedTypes = new Set();
  for (const d of declarations) {
    if (d.extendsName) referencedTypes.add(d.extendsName.split('.').pop());
    for (const f of d.fields) {
      for (const tok of extractTypeTokens(f.type)) referencedTypes.add(tok);
    }
    for (const m of d.methods) {
      for (const tok of extractTypeTokens(m.returnType)) referencedTypes.add(tok);
      for (const a of m.args) {
        for (const tok of extractTypeTokens(a.type)) referencedTypes.add(tok);
      }
      for (const t of m.throws) {
        for (const tok of extractTypeTokens(t.type)) referencedTypes.add(tok);
      }
    }
  }

  const findings = [];
  const addFinding = (decl, severity, category, rule, line, target, message) => {
    const f = { severity, category, rule, line, target, message };
    findings.push(f);
    if (decl) decl.findings.push(f);
  };

  for (const d of declarations) {
    if (d.kind === 'struct' || d.kind === 'union' || d.kind === 'exception') {
      const seenIds = new Map();
      for (const f of d.fields) {
        if (f.id !== null) {
          if (f.id <= 0) {
            addFinding(
              d,
              'error',
              'Wire Compatibility',
              'negative-field-id',
              f.line,
              `${d.name}.${f.name}`,
              `Field "${f.name}" uses non-positive field ID ${f.id}; Thrift field IDs must be positive integers.`,
            );
          }
          if (seenIds.has(f.id)) {
            const prev = seenIds.get(f.id);
            addFinding(
              d,
              'error',
              'Wire Compatibility',
              'duplicate-field-id',
              f.line,
              `${d.name}.${f.name}`,
              `Field "${f.name}" reuses field ID ${f.id} already assigned to "${prev.name}" (line ${prev.line}).`,
            );
          } else {
            seenIds.set(f.id, f);
          }
        }

        if (f.requiredness === 'required') {
          addFinding(
            d,
            'warning',
            'Wire Compatibility',
            'required-field-hazard',
            f.line,
            `${d.name}.${f.name}`,
            `Field "${f.name}" is marked required; required fields cannot be removed safely without breaking older Thrift clients.`,
          );
        }

        // Missing default value on primitive/enum field
        const isPrimOrEnum = PRIMITIVE_TYPES.has(f.type) || enumNames.has(f.type);
        if (d.kind === 'struct' && isPrimOrEnum && !f.defaultVal) {
          addFinding(
            d,
            'warning',
            'Schema Hygiene',
            'missing-default-value',
            f.line,
            `${d.name}.${f.name}`,
            `Struct field "${f.name}: ${f.type}" has no explicit default value.`,
          );
        }
      }
    }

    if (d.kind === 'service') {
      for (const m of d.methods) {
        const seenArgIds = new Map();
        for (const a of m.args) {
          if (a.id !== null) {
            if (a.id <= 0) {
              addFinding(
                d,
                'error',
                'Wire Compatibility',
                'negative-field-id',
                m.line,
                `${d.name}.${m.name}(${a.name})`,
                `Method argument "${a.name}" uses non-positive field ID ${a.id}.`,
              );
            }
            if (seenArgIds.has(a.id)) {
              addFinding(
                d,
                'error',
                'Wire Compatibility',
                'duplicate-field-id',
                m.line,
                `${d.name}.${m.name}(${a.name})`,
                `Method argument "${a.name}" duplicates field ID ${a.id} in ${d.name}.${m.name}.`,
              );
            } else {
              seenArgIds.set(a.id, a);
            }
          }
        }
        for (const t of m.throws) {
          const exName = t.type.includes('.') ? t.type.split('.').pop() : t.type;
          const isExternal = t.type.includes('.');
          if (!isExternal && kindByName.get(exName) !== 'exception') {
            addFinding(
              d,
              'error',
              'RPC Contract',
              'missing-throws-definition',
              m.line,
              `${d.name}.${m.name}`,
              `Method "${m.name}" throws "${t.type}", which is not declared as an exception in this IDL.`,
            );
          }
        }
      }
    }

    if ((d.kind === 'struct' || d.kind === 'union' || d.kind === 'enum') && !referencedTypes.has(d.name)) {
      addFinding(
        d,
        'warning',
        'Schema Hygiene',
        'unused-type',
        d.line,
        d.name,
        `${d.kind} "${d.name}" is never referenced by any service method or other type in this IDL.`,
      );
    }
  }

  // Flatten fields for the Fields & IDs tab
  const allFields = [];
  for (const d of declarations) {
    if (d.kind === 'struct' || d.kind === 'union' || d.kind === 'exception') {
      for (const f of d.fields) {
        allFields.push({
          declIndex: d.index,
          parentKind: d.kind,
          parentName: d.name,
          line: f.line,
          id: f.id !== null ? f.id : '-',
          requiredness: f.requiredness,
          name: f.name,
          type: f.type,
          defaultVal: f.defaultVal || '-',
        });
      }
    }
  }

  const allMethods = [];
  for (const d of declarations) {
    if (d.kind === 'service') {
      for (const m of d.methods) {
        allMethods.push({
          declIndex: d.index,
          serviceName: d.name,
          line: m.line,
          name: m.name,
          returnType: m.returnType,
          oneway: m.oneway,
          argsSummary: m.args.map((a) => `${a.id != null ? `${a.id}:` : ''}${a.type} ${a.name}`).join(', '),
          throwsSummary: m.throws.map((t) => `${t.id != null ? `${t.id}:` : ''}${t.type} ${t.name}`).join(', '),
        });
      }
    }
  }

  const rows = declarations.map((d) => {
    const errorCount = d.findings.filter((f) => f.severity === 'error').length;
    const warningCount = d.findings.filter((f) => f.severity === 'warning').length;
    let signature = '';
    if (d.kind === 'service') {
      signature = `${d.methods.length} method${d.methods.length === 1 ? '' : 's'}${d.extendsName ? ` extends ${d.extendsName}` : ''}`;
    } else if (d.kind === 'enum') {
      signature = `${d.enumValues.length} value${d.enumValues.length === 1 ? '' : 's'}`;
    } else {
      const reqCount = d.fields.filter((f) => f.requiredness === 'required').length;
      const optCount = d.fields.filter((f) => f.requiredness === 'optional').length;
      signature = `${d.fields.length} field${d.fields.length === 1 ? '' : 's'} (${reqCount} req / ${optCount} opt)`;
    }

    const attrs = [
      { key: 'Kind', value: d.kind },
      { key: 'Name', value: d.name },
      { key: 'Lines', value: `${d.line}..${d.endLine}` },
      { key: 'Summary', value: signature },
    ];
    if (d.extendsName) attrs.push({ key: 'Extends', value: d.extendsName });
    if (d.kind === 'service') {
      attrs.push({
        key: 'Methods',
        value: d.methods.map((m) => `${m.oneway ? 'oneway ' : ''}${m.returnType} ${m.name}(${m.args.length} args)${m.throws.length ? ` throws (${m.throws.map((t) => t.type).join(', ')})` : ''}`).join('; ') || '(none)',
      });
    } else if (d.kind === 'enum') {
      attrs.push({ key: 'Values', value: d.enumValues.map((v) => `${v.name}=${v.value}`).join(', ') || '(none)' });
    } else {
      attrs.push({
        key: 'Fields',
        value: d.fields.map((f) => `${f.id != null ? `${f.id}:` : ''}${f.requiredness !== 'default' ? `${f.requiredness} ` : ''}${f.type} ${f.name}${f.defaultVal ? ` = ${f.defaultVal}` : ''}`).join('; ') || '(none)',
      });
    }

    const badge = d.kind === 'service' ? 'rpc' : (d.kind === 'exception' ? 'throws' : '');
    const risk = errorCount > 0 ? `${errorCount} error${errorCount === 1 ? '' : 's'}` : (warningCount > 0 ? `${warningCount} warning${warningCount === 1 ? '' : 's'}` : 'ok');

    return {
      index: d.index,
      line: d.line,
      endLine: d.endLine,
      kind: d.kind,
      name: d.name,
      signature,
      badge,
      risk,
      errorCount,
      warningCount,
      findings: d.findings,
      attrs,
      raw: d.raw,
    };
  });

  const stats = {
    declCount: declarations.length,
    serviceCount: declarations.filter((d) => d.kind === 'service').length,
    methodCount: allMethods.length,
    structCount: declarations.filter((d) => d.kind === 'struct').length,
    unionCount: declarations.filter((d) => d.kind === 'union').length,
    enumCount: declarations.filter((d) => d.kind === 'enum').length,
    exceptionCount: declarations.filter((d) => d.kind === 'exception').length,
    fieldCount: allFields.length,
    includeCount: includes.length,
    namespaceCount: namespaces.length,
    findingErrors: findings.filter((f) => f.severity === 'error').length,
    findingWarnings: findings.filter((f) => f.severity === 'warning').length,
  };

  return {
    title: fileName,
    namespaces,
    namespaceSummary: namespaces.length ? namespaces.map((n) => `${n.scope}:${n.name}`).join(', ') : '(none)',
    includes,
    typedefs,
    totalLines: rawLines.length,
    declarations,
    rows,
    fields: allFields,
    methods: allMethods,
    findings,
    stats,
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# Apache Thrift Wire-Safety & RPC Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    totalErrors += e.parsed.stats.findingErrors;
    totalWarnings += e.parsed.stats.findingWarnings;
  }
  out.push(`- **Files audited:** ${entries.length}`);
  out.push(`- **Total errors:** ${totalErrors}`);
  out.push(`- **Total warnings:** ${totalWarnings}`);
  out.push('');

  for (const { fileName, parsed } of entries) {
    out.push(`## ${fileName}`);
    out.push('');
    out.push(`- **Namespaces:** \`${parsed.namespaceSummary}\` | **Includes:** ${parsed.stats.includeCount}`);
    out.push(`- **Declarations:** ${parsed.stats.serviceCount} services (${parsed.stats.methodCount} methods), ${parsed.stats.structCount} structs, ${parsed.stats.unionCount} unions, ${parsed.stats.enumCount} enums, ${parsed.stats.exceptionCount} exceptions`);
    out.push('');
    if (!parsed.findings.length) {
      out.push('No Thrift wire-safety or RPC contract findings detected.');
    } else {
      out.push('| Severity | Rule | Line | Target | Message |');
      out.push('| --- | --- | ---: | --- | --- |');
      for (const f of parsed.findings) {
        out.push(`| ${f.severity.toUpperCase()} | \`${f.rule}\` | ${f.line} | \`${f.target}\` | ${f.message.replace(/\|/g, '\\|')} |`);
      }
    }
    out.push('');
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, left, rightName, right) {
  const out = [
    `# Apache Thrift IDL Diff: ${leftName} -> ${rightName}`,
    '',
    `- **Namespaces:** \`${left.namespaceSummary}\` -> \`${right.namespaceSummary}\``,
    '',
    '## Breaking RPC & Struct Changes',
    '',
  ];

  const leftMap = new Map(left.declarations.map((d) => [d.name, d]));
  const rightMap = new Map(right.declarations.map((d) => [d.name, d]));
  const breaking = [];
  const added = [];

  for (const [name, ld] of leftMap) {
    if (!rightMap.has(name)) {
      breaking.push(`Removed ${ld.kind} \`${name}\` (wire/RPC breaking)`);
      continue;
    }
    const rd = rightMap.get(name);
    if (ld.kind !== rd.kind) {
      breaking.push(`Changed kind of \`${name}\`: ${ld.kind} -> ${rd.kind} (breaking)`);
      continue;
    }
    if (ld.kind === 'service') {
      const lmMap = new Map(ld.methods.map((m) => [m.name, m]));
      const rmMap = new Map(rd.methods.map((m) => [m.name, m]));
      for (const [mn, lm] of lmMap) {
        if (!rmMap.has(mn)) breaking.push(`Removed RPC method \`${name}.${mn}\``);
        else {
          const rm = rmMap.get(mn);
          if (lm.returnType !== rm.returnType) breaking.push(`Changed return type of \`${name}.${mn}\`: \`${lm.returnType}\` -> \`${rm.returnType}\``);
        }
      }
      for (const [mn] of rmMap) {
        if (!lmMap.has(mn)) added.push(`Added RPC method \`${name}.${mn}\``);
      }
    } else if (ld.kind === 'struct' || ld.kind === 'union' || ld.kind === 'exception') {
      const lfMap = new Map(ld.fields.map((f) => [f.name, f]));
      const rfMap = new Map(rd.fields.map((f) => [f.name, f]));
      for (const [fn, lf] of lfMap) {
        if (!rfMap.has(fn)) breaking.push(`Removed field \`${name}.${fn}\` (ID ${lf.id})`);
        else {
          const rf = rfMap.get(fn);
          if (lf.id !== rf.id) breaking.push(`Changed field ID on \`${name}.${fn}\`: ${lf.id} -> ${rf.id}`);
          if (lf.type !== rf.type) breaking.push(`Changed field type on \`${name}.${fn}\`: \`${lf.type}\` -> \`${rf.type}\``);
        }
      }
      for (const [fn, rf] of rfMap) {
        if (!lfMap.has(fn)) {
          if (rf.requiredness === 'required') breaking.push(`Added required field \`${name}.${fn}\` (ID ${rf.id})`);
          else added.push(`Added field \`${name}.${fn}\` (ID ${rf.id}, \`${rf.type}\`)`);
        }
      }
    }
  }
  for (const [name, rd] of rightMap) {
    if (!leftMap.has(name)) added.push(`Added ${rd.kind} \`${name}\``);
  }

  out.push(breaking.length ? breaking.map((b) => `- ${b}`).join('\n') : '- None detected.');
  out.push('');
  out.push('## Additive / Compatible Changes');
  out.push(added.length ? added.map((a) => `- ${a}`).join('\n') : '- None.');
  out.push('');
  out.push('## Wire-Safety Finding Deltas');
  out.push(`- **${leftName}:** ${left.stats.findingErrors} errors, ${left.stats.findingWarnings} warnings`);
  out.push(`- **${rightName}:** ${right.stats.findingErrors} errors, ${right.stats.findingWarnings} warnings`);
  out.push('');
  return out.join('\n');
}

function csvEsc(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildRpcCatalogCsv(parsed) {
  const lines = ['service,method,return_type,oneway,arguments,throws,line'];
  for (const m of parsed.methods) {
    lines.push([
      m.serviceName, m.name, m.returnType, m.oneway ? 'yes' : 'no', m.argsSummary, m.throwsSummary, m.line,
    ].map(csvEsc).join(','));
  }
  return lines.join('\n') + '\n';
}

function buildRpcCatalogMarkdown(parsed, fileName) {
  const out = [
    `# Apache Thrift Service & Method Catalog: ${fileName}`,
    '',
    `- **Namespaces:** \`${parsed.namespaceSummary}\``,
    `- **Services:** ${parsed.stats.serviceCount} (${parsed.stats.methodCount} methods) | **Structs/Unions/Exceptions:** ${parsed.stats.structCount}/${parsed.stats.unionCount}/${parsed.stats.exceptionCount}`,
    '',
    '## RPC Methods',
    '',
    '| Service | Method | Return | Oneway | Arguments | Throws | Line |',
    '| --- | --- | --- | --- | --- | --- | ---: |',
  ];
  for (const m of parsed.methods) {
    out.push(`| \`${m.serviceName}\` | \`${m.name}\` | \`${m.returnType}\` | ${m.oneway ? 'yes' : 'no'} | \`${m.argsSummary || '-'}\` | \`${m.throwsSummary || '-'}\` | ${m.line} |`);
  }
  out.push('');
  out.push('## Struct, Union & Exception Fields');
  out.push('');
  out.push('| Parent | Kind | ID | Requiredness | Field | Type | Default | Line |');
  out.push('| --- | --- | ---: | --- | --- | --- | --- | ---: |');
  for (const f of parsed.fields) {
    out.push(`| \`${f.parentName}\` | ${f.parentKind} | ${f.id} | ${f.requiredness} | \`${f.name}\` | \`${f.type}\` | \`${f.defaultVal}\` | ${f.line} |`);
  }
  out.push('');
  return out.join('\n');
}

module.exports = {
  PRIMITIVE_TYPES,
  parseThriftIdl,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildRpcCatalogCsv,
  buildRpcCatalogMarkdown,
};
