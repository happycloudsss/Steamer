# @specHash 0000000000000000
# @coverage commands=Start,Complete invariants=INV-WO-02
# @test total=4 passed=3
"""WorkOrder 聚合参考实现（旧 specHash，演示 stale + partial）。"""


class WorkOrder:
    def __init__(self, work_order_id: str, planned_qty: int):
        self.work_order_id = work_order_id
        self.planned_qty = planned_qty
        self.completed_qty = 0
        self.status = "Draft"
