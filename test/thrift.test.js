'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseThriftIdl,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildRpcCatalogCsv,
  buildRpcCatalogMarkdown,
} = require('../src/thrift');
const { ThriftViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

test('parses payments-rpc.thrift and flags duplicate ID, negative ID, required hazard, missing throws, unused type and missing default', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'payments-rpc.thrift'));
  const parsed = parseThriftIdl(buf, 'payments-rpc.thrift');
  assert.equal(parsed.namespaces.length, 2);
  assert.equal(parsed.includes.length, 1);
  assert.equal(parsed.stats.serviceCount, 1);
  assert.equal(parsed.stats.methodCount, 2);
  assert.equal(parsed.stats.structCount, 2);
  assert.equal(parsed.stats.unionCount, 1);
  assert.equal(parsed.stats.enumCount, 2);
  assert.equal(parsed.stats.exceptionCount, 1);
  const rules = new Set(parsed.findings.map((f) => f.rule));
  assert.ok(rules.has('duplicate-field-id'));
  assert.ok(rules.has('negative-field-id'));
  assert.ok(rules.has('required-field-hazard'));
  assert.ok(rules.has('missing-throws-definition'));
  assert.ok(rules.has('unused-type'));
  assert.ok(rules.has('missing-default-value'));
});

test('parses clean-inventory.thrift with zero findings', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean-inventory.thrift'));
  const parsed = parseThriftIdl(buf, 'clean-inventory.thrift');
  assert.equal(parsed.stats.serviceCount, 1);
  assert.equal(parsed.stats.methodCount, 2);
  assert.equal(parsed.findings.length, 0);
});

test('ThriftViewModel filters by kind, findings and text', () => {
  const buf = fs.readFileSync(path.join(__dirname, '..', 'samples', 'payments-rpc.thrift'));
  const parsed = parseThriftIdl(buf, 'payments-rpc.thrift');
  const vm = new ThriftViewModel(parsed, 'payments-rpc.thrift', buf.length);
  assert.equal(vm.setFilter({ text: '', kind: 'service' }), 1);
  assert.equal(vm.setFilter({ text: '', kind: 'exception' }), 1);
  assert.ok(vm.setFilter({ text: '', kind: 'findings' }) >= 3);
  assert.equal(vm.setFilter({ text: 'idempotency_key', kind: '' }), 1);
  const det = vm.detail(1);
  assert.ok(det && det.name === 'Currency');
});

test('Pro report builders produce audit Markdown, diff Markdown, CSV and Markdown RPC catalog', () => {
  const left = parseThriftIdl(fs.readFileSync(path.join(__dirname, '..', 'samples', 'payments-rpc.thrift')), 'payments-rpc.thrift');
  const right = parseThriftIdl(fs.readFileSync(path.join(__dirname, '..', 'samples', 'clean-inventory.thrift')), 'clean-inventory.thrift');
  const audit = buildAuditMarkdown([{ fileName: 'payments-rpc.thrift', parsed: left }]);
  assert.match(audit, /Apache Thrift Wire-Safety & RPC Audit/);
  assert.match(audit, /missing-throws-definition/);
  const diff = buildDiffMarkdown('payments-rpc.thrift', left, 'clean-inventory.thrift', right);
  assert.match(diff, /Breaking RPC & Struct Changes/);
  assert.match(diff, /Wire-Safety Finding Deltas/);
  const csv = buildRpcCatalogCsv(left);
  assert.match(csv, /^service,method,return_type,oneway,arguments,throws,line/);
  const md = buildRpcCatalogMarkdown(left, 'payments-rpc.thrift');
  assert.match(md, /Apache Thrift Service & Method Catalog/);
});

test('editorHtml enforces strict CSP with nonce and no unsafe-inline', () => {
  const html = editorHtml({ cspSource: 'vscode-webview://test', script: 'v.js', styleUri: 'v.css', title: 'payments-rpc.thrift', nonce: 'thrift123' });
  assert.match(html, /default-src 'none'/);
  assert.match(html, /script-src 'nonce-thrift123'/);
  assert.doesNotMatch(csp('vscode-webview://test', 'thrift123'), /unsafe-inline/);
});
