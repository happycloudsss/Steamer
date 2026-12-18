<template>
  <div class="nonsim">
    <span class="badge-left">视觉示意，非仿真</span>
    <span class="note"><slot>仅用于视觉/流程示意，不承载可执行语义；非验收依据</slot></span>
  </div>
</template>

<style scoped>
.nonsim {
  display: flex; align-items: center; gap: 10px; padding: 7px 11px; margin-bottom: 10px;
  border-radius: 6px; background: #FFF4E3; color: #9A5B00; border: 1px solid #FFE2B8;
}
.badge-left { font-size: 11.5px; font-weight: 700; white-space: nowrap; }
.note { font-size: 11px; color: #B26A00; opacity: .9; }
</style>
