# Lot 伪代码（PDL）

```text
PROCEDURE Start(lot, equipment):
  ASSERT lot.status == Created
  ASSERT equipment.status == Idle
  lot.status <- InProduction
  lot.routeStep <- 0
  EMIT LotStarted(lot.lotId)

PROCEDURE Complete(lot):
  ASSERT lot.status == InProduction
  ASSERT lot.qty <= lot.plannedQty
  lot.status <- Completed
  EMIT LotCompleted(lot.lotId)
```
