// @specHash 47e6d1bf714b90b6
// 无 @coverage 无 @test → completeness=unknown（宁可灰不瞎判完成），sync=synced
export interface Equipment {
  equipmentId: string;
  equipmentClass: 'CNC' | 'ROBOT' | 'OVEN';
  status: 'Offline' | 'Idle' | 'Running' | 'Maintenance';
  spindleSpeed: number;
}

export function createEquipment(id: string): Equipment {
  return { equipmentId: id, equipmentClass: 'CNC', status: 'Offline', spindleSpeed: 0 };
}
