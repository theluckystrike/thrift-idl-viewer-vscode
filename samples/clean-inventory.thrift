// Clean Apache Thrift IDL with zero compatibility findings
namespace java com.acme.inventory
namespace go acme.inventory

enum StockState {
  IN_STOCK = 1,
  LOW_STOCK = 2,
  OUT_OF_STOCK = 3
}

struct SkuItem {
  1: optional string sku = "",
  2: optional i32 available = 0,
  3: optional StockState state = StockState.IN_STOCK
}

exception InventoryError {
  1: optional i32 code = 0,
  2: optional string message = ""
}

service InventoryService {
  SkuItem getSku(1: string sku) throws (1: InventoryError err),
  bool reserveSku(1: string sku, 2: i32 count) throws (1: InventoryError err)
}
