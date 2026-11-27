// Sample Apache Thrift IDL with intentional wire-safety and RPC findings
include "shared.thrift"

namespace java com.acme.payments
namespace py acme.payments

enum Currency {
  USD = 1,
  EUR = 2,
  GBP = 3
}

enum UnusedLegacyStatus {
  OPEN = 0,
  CLOSED = 1
}

struct ChargeRequest {
  1: required string idempotency_key,
  2: optional i64 amount_cents,
  2: optional Currency currency = Currency.USD,
  -1: optional string trace_id = ""
}

struct ChargeReceipt {
  1: optional string receipt_id = "",
  2: optional bool settled = false
}

union PaymentInstrument {
  1: string card_token,
  2: string bank_account_id
}

exception PaymentDeclined {
  1: optional i32 code = 0,
  2: optional string reason = ""
}

service PaymentGateway {
  ChargeReceipt charge(1: ChargeRequest req, 2: PaymentInstrument instrument) throws (1: PaymentDeclined declined, 2: MissingAuditException err),
  oneway void notifyWebhook(1: string event_id)
}
