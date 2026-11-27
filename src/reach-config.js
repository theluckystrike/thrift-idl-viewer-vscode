'use strict';
module.exports = {
  prefix: 'zovoThrift',
  triesKey: 'zovoThrift.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditIdl', title: 'Audit Thrift wire-safety and RPC contracts', command: 'zovoThrift.auditIdl' },
    { id: 'diffIdls', title: 'Compare two Apache Thrift IDL files', command: 'zovoThrift.diffIdls' },
    { id: 'exportRpcDocs', title: 'Export Thrift service and method catalog', command: 'zovoThrift.exportRpcDocs' },
  ],
};
