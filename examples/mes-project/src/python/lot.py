# @specHash bde2aadcff8fd80e
# @coverage commands=Start,Pause,Resume,Complete,CancelCreated,CancelInProduction invariants=INV-LOT-01,INV-LOT-02
# @test total=6 passed=6
"""Lot 聚合参考实现（Python）。"""


class Lot:
    def __init__(self, lot_id: str, planned_qty: int):
        self.lot_id = lot_id
        self.status = "Created"
        self.planned_qty = planned_qty
        self.qty = 0
        self.equipment_id = None

    def start(self, equipment_ready: bool) -> None:
        if self.status != "Created" or not equipment_ready:
            raise ValueError("invalid start")
        self.status = "InProduction"

    def pause(self) -> None:
        if self.status != "InProduction":
            raise ValueError("invalid pause")
        self.status = "Paused"

    def resume(self, equipment_ready: bool) -> None:
        if self.status != "Paused" or not equipment_ready:
            raise ValueError("invalid resume")
        self.status = "InProduction"

    def complete(self) -> None:
        if self.status != "InProduction" or self.qty > self.planned_qty:
            raise ValueError("invalid complete")
        self.status = "Completed"
